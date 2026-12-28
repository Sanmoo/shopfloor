package main

import (
	"bufio"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"net"
	"os"
	"path/filepath"
	"sync"
	"time"
)

const (
	maxAnswers     = 256
	maxAnswerBytes = 32 << 20
)

// version is what `hello` answers. The Release writes its own, with -ldflags "-X main.version=<version>".
var version = "development"

// second is the second of the protocol. The tests make it shorter.
var second = time.Second

// command is one identity, from the first request on.
type command struct {
	// Null when it never ran here: it is of an earlier server, or was interrupted before it arrived.
	group  *group
	number int

	interrupted   chan struct{}
	interruptOnce sync.Once
	// It answers `running` until `done` is closed.
	done   chan struct{}
	answer reply
	// It did not start, and the journal does not have it.
	isUnrecorded bool
}

type server struct {
	root     string
	resource *string
	// The /factory of the sandbox. A link that leaves it is refused.
	folder *os.Root
	// Of the image, for the commands.
	user *user
	env  []string
	// Closed when no command needs to wait for the daemon any more.
	docker chan struct{}
	// What the daemon of the image writes. Null: the image has none.
	daemon *capture
	// Closed when the daemon answers.
	answers chan struct{}

	mu       sync.Mutex
	journal  *journal
	commands map[string]*command
	groups   map[string]*group
	// The works on files that a transfer names.
	transfers map[string]*command
	// Of the environment contract. There is only one.
	verification *command
	// The commands that ended here, from the oldest.
	answered      []*command
	answeredBytes int
}

func listen(socket, root, resource string) error {
	// The watcher holds the other end, and never writes.
	go func() {
		io.Copy(io.Discard, os.Stdin)
		os.Exit(1)
	}()
	s := newServer(root)
	if err := s.open(resource); err != nil {
		return err
	}
	if err := s.startDocker(); err != nil {
		return err
	}
	// Only a server that ended can have left it.
	if err := os.Remove(socket); err != nil && !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	listener, err := net.Listen("unix", socket)
	if err != nil {
		return err
	}
	for {
		connection, err := listener.Accept()
		if err != nil {
			// Only the lack of a resource, like files, fails here, and it passes.
			time.Sleep(second)
			continue
		}
		go s.attend(connection)
	}
}

func newServer(root string) *server {
	return &server{root: root, commands: map[string]*command{}, groups: map[string]*group{}, transfers: map[string]*command{}, docker: make(chan struct{}), answers: make(chan struct{})}
}

func (s *server) open(resource string) error {
	root, err := os.OpenRoot(filepath.Join("/", s.root))
	if err != nil {
		return err
	}
	defer root.Close()
	if err := root.MkdirAll("factory", 0o755); err != nil {
		return err
	}
	if s.folder, err = root.OpenRoot("factory"); err != nil {
		return err
	}
	if resource != "" {
		if err := s.folder.WriteFile("resource", []byte(resource), 0o644); err != nil {
			return err
		}
	}
	if content, err := s.folder.ReadFile("resource"); err == nil {
		s.resource = new(string(content))
	} else if !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	if s.user, s.env, err = readImage(s.folder); err != nil {
		return err
	}
	if err := s.folder.MkdirAll("transfers", 0o700); err != nil {
		return err
	}
	file, err := s.folder.OpenFile("commands", os.O_RDWR|os.O_CREATE|os.O_APPEND, 0o600)
	if err != nil {
		return err
	}
	journal, entries, err := openJournal(file)
	if err != nil {
		return err
	}
	s.journal = journal
	for _, e := range entries {
		if e.Interrupted {
			s.commands[e.ID] = settled(neverRan())
		} else {
			s.commands[e.ID] = settled(reply{Kind: "lost"})
		}
	}
	return nil
}

func settled(answer reply) *command {
	c := newCommand()
	c.answer = answer
	close(c.done)
	return c
}

func newCommand() *command {
	return &command{interrupted: make(chan struct{}), done: make(chan struct{}), answer: reply{Kind: "running"}}
}

func neverRan() reply {
	return reply{Kind: "interrupted", Outputs: &Outputs{Stdout: []byte{}, Stderr: []byte{}}}
}

func (s *server) attend(connection net.Conn) {
	defer connection.Close()
	line, err := bufio.NewReader(connection).ReadBytes('\n')
	if err != nil {
		return
	}
	var answer reply
	if r, err := parseRequest(line); err != nil {
		answer = failed("error", err)
	} else {
		answer = s.answer(r)
	}
	// Whoever lost the connection asks again.
	json.NewEncoder(connection).Encode(answer)
}

func (s *server) answer(r request) reply {
	switch r.Op {
	case "hello":
		select {
		case <-s.docker:
		default:
			return reply{Kind: "running"}
		}
		return reply{Kind: "ready", Ready: &Ready{Version: version, Resource: s.resource}}
	case "run":
		return s.run(r)
	case "interrupt":
		return s.interrupt(r.ID)
	case "end":
		return s.end(r.Group)
	case "read":
		return s.read(r)
	case "write":
		return s.write(r)
	case "place", "unpack", "split":
		return s.transfer(r)
	case "forget":
		return s.forget(r.Transfer)
	case "verify":
		return s.verify(r)
	}
	return failed("error", errors.New("malformed request: unknown op "+r.Op))
}

func (s *server) run(r request) reply {
	c, err := s.command(r)
	if err != nil {
		return failed("error", err)
	}
	return s.wait(c, r.WaitSeconds)
}

func (s *server) wait(c *command, seconds int) reply {
	select {
	case <-c.done:
	case <-time.After(time.Duration(seconds) * second):
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	return c.answer
}

// command finds the command of that identity, or starts it.
func (s *server) command(r request) (*command, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if c := s.commands[r.ID]; c != nil {
		return c, nil
	}
	if err := s.journal.add(entry{ID: r.ID}); err != nil {
		if _, isOut := errors.AsType[notRecorded](err); !isOut {
			return nil, err
		}
		c := settled(failed("not-started", err))
		c.isUnrecorded = true
		s.commands[r.ID] = c
		return c, nil
	}
	c := newCommand()
	s.commands[r.ID] = c
	if err := s.start(c, r); err != nil {
		s.finish(c, failed("not-started", err))
	}
	return c, nil
}

func (s *server) start(c *command, r request) error {
	null, err := os.Open(os.DevNull)
	if err != nil {
		return err
	}
	defer null.Close()
	stdout, toStdout, err := newCapture(r.MaxOutputBytes)
	if err != nil {
		return err
	}
	defer toStdout.Close()
	stderr, toStderr, err := newCapture(r.MaxOutputBytes)
	if err != nil {
		stdout.settle()
		return err
	}
	defer toStderr.Close()
	if s.groups[r.Group] == nil {
		if err := s.createGroup(r.Group); err != nil {
			stdout.settle()
			stderr.settle()
			return err
		}
	}
	c.group = s.groups[r.Group]
	var ended <-chan result
	c.number, ended = c.group.ask(order{Argv: r.Argv, Cwd: r.Cwd, User: s.user}, int(null.Fd()), int(toStdout.Fd()), int(toStderr.Fd()))
	go func() {
		answer := s.follow(c, ended, time.Duration(r.Seconds)*second)
		if r.Single {
			s.end(r.Group)
		}
		stdout.settle()
		stderr.settle()
		if answer.Outputs != nil {
			*answer.Outputs = Outputs{stdout.kept, stderr.kept, stdout.omitted(), stderr.omitted()}
		}
		s.mu.Lock()
		defer s.mu.Unlock()
		s.finish(c, answer)
	}()
	return nil
}

func (s *server) createGroup(name string) error {
	g, err := newGroup(s.root, s.env)
	if err != nil {
		return err
	}
	s.groups[name] = g
	go func() {
		g.receive()
		s.mu.Lock()
		delete(s.groups, name)
		s.mu.Unlock()
		close(g.gone)
	}()
	return nil
}

// follow waits for the end of the command, whatever brings it. The outputs are still to be filled.
func (s *server) follow(c *command, ended <-chan result, limit time.Duration) reply {
	select {
	case r := <-ended:
		if r.NotStarted != "" {
			return reply{Kind: "not-started", Detail: r.NotStarted}
		}
		return reply{Kind: "finished", ExitCode: &r.ExitCode, Outputs: &Outputs{}}
	case <-time.After(limit):
		c.group.kill(c.number)
		return reply{Kind: "timed-out", Outputs: &Outputs{}}
	case <-c.interrupted:
		c.group.kill(c.number)
		return reply{Kind: "interrupted", Outputs: &Outputs{}}
	case <-c.group.gone:
		s.mu.Lock()
		defer s.mu.Unlock()
		if c.group.ending {
			return reply{Kind: "interrupted", Outputs: &Outputs{}}
		}
		return reply{Kind: "lost"}
	}
}

// finish needs the lock.
func (s *server) finish(c *command, answer reply) {
	c.answer = answer
	close(c.done)
	s.answered = append(s.answered, c)
	s.answeredBytes += answer.size()
	for len(s.answered) > maxAnswers || s.answeredBytes > maxAnswerBytes {
		oldest := s.answered[0]
		s.answered = s.answered[1:]
		s.answeredBytes -= oldest.answer.size()
		oldest.answer = reply{Kind: "lost"}
	}
}

func (s *server) interrupt(id string) reply {
	s.mu.Lock()
	c := s.commands[id]
	if c == nil || c.isUnrecorded {
		defer s.mu.Unlock()
		if err := s.journal.add(entry{ID: id, Interrupted: true}); err != nil {
			return failed("error", err)
		}
		s.commands[id] = settled(neverRan())
		return reply{Kind: "stopped"}
	}
	s.mu.Unlock()
	c.interruptOnce.Do(func() { close(c.interrupted) })
	<-c.done
	if c.group != nil {
		// It may have ended and left something in its session.
		c.group.kill(c.number)
	}
	return reply{Kind: "stopped"}
}

func (s *server) end(name string) reply {
	s.mu.Lock()
	g := s.groups[name]
	if g != nil {
		g.ending = true
		g.process.Process.Kill()
	}
	s.mu.Unlock()
	if g != nil {
		<-g.gone
	}
	return reply{Kind: "ended"}
}

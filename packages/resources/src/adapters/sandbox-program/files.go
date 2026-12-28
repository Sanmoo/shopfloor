package main

import (
	"bufio"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"syscall"
)

// filesGroup is the group of the operations on files. A request cannot name it.
const filesGroup = ""

func (s *server) read(r request) reply {
	return s.operate(r, nil, nil, func(answer reply, from *bufio.Reader) (reply, error) {
		content, err := io.ReadAll(from)
		if size := int64(len(content)); size > r.MaxBytes {
			return reply{Kind: "too-large", Bytes: &size}, err
		}
		answer.Content = &content
		return answer, err
	})
}

func (s *server) write(r request) reply {
	content, sum := r.Content, sha256.Sum256(r.Content)
	r = request{Op: "place", Path: r.Path, Bytes: int64(len(content)), SHA256: hex.EncodeToString(sum[:])}
	answer := s.operate(r, nil, func(to io.Writer) { to.Write(content) }, nil)
	if answer.Kind == "placed" {
		answer.Kind = "written"
	}
	return answer
}

// transfer starts the work of that identity, or finds it.
func (s *server) transfer(r request) reply {
	s.mu.Lock()
	c := s.transfers[r.Transfer]
	if c == nil {
		c = newCommand()
		s.transfers[r.Transfer] = c
		go func() {
			var answer reply
			if r.Op == "split" {
				answer = s.split(r, c.interrupted)
			} else {
				answer = s.operate(r, c.interrupted, func(to io.Writer) { s.join(r.Transfer, to) }, nil)
			}
			// They are of no more use. What cannot be removed ends with the sandbox.
			if answer.Kind != "split" {
				s.folder.RemoveAll(pieces(r.Transfer))
			}
			s.mu.Lock()
			defer s.mu.Unlock()
			c.answer = answer
			close(c.done)
		}()
	}
	s.mu.Unlock()
	return s.wait(c, r.WaitSeconds)
}

// forget returns when nothing of the transfer goes on. A late request of it does nothing.
func (s *server) forget(transfer string) reply {
	s.mu.Lock()
	c := s.transfers[transfer]
	if c == nil {
		c = settled(reply{})
		s.transfers[transfer] = c
	}
	s.mu.Unlock()
	c.interruptOnce.Do(func() { close(c.interrupted) })
	<-c.done
	s.mu.Lock()
	c.answer = reply{Kind: "forgotten"}
	s.mu.Unlock()
	if err := s.folder.RemoveAll(pieces(transfer)); err != nil {
		return failed("error", err)
	}
	return reply{Kind: "forgotten"}
}

func pieces(transfer string) string { return "transfers/" + transfer }

func piece(transfer string, n int) string { return fmt.Sprintf("transfers/%s/%d", transfer, n) }

// join writes the pieces, in order. If one is missing, who reads finds that the content is not the expected one.
func (s *server) join(transfer string, to io.Writer) {
	for n := 0; ; n++ {
		from, err := s.folder.Open(piece(transfer, n))
		if err != nil {
			return
		}
		_, err = io.Copy(to, from)
		from.Close()
		if err != nil {
			return
		}
	}
}

func (s *server) split(r request, stop <-chan struct{}) reply {
	return s.operate(r, stop, nil, func(answer reply, from *bufio.Reader) (reply, error) {
		if err := s.folder.MkdirAll(pieces(r.Transfer), 0o700); err != nil {
			return answer, err
		}
		hash := sha256.New()
		var count int
		var size int64
		for ; ; count++ {
			if _, err := from.Peek(1); err == io.EOF {
				break
			} else if err != nil {
				return answer, err
			}
			to, err := s.folder.OpenFile(piece(r.Transfer, count), os.O_WRONLY|os.O_CREATE|os.O_TRUNC, 0o600)
			if err != nil {
				return answer, err
			}
			n, err := io.Copy(io.MultiWriter(to, hash), io.LimitReader(from, r.PieceBytes))
			size += n
			if err := errors.Join(err, to.Close()); err != nil {
				return answer, err
			}
		}
		if size > r.MaxBytes {
			return reply{Kind: "too-large", Bytes: &size}, nil
		}
		answer.Pieces, answer.Bytes, answer.SHA256 = &count, &size, hex.EncodeToString(hash.Sum(nil))
		return answer, nil
	})
}

// operate runs the operation in a process that has the root and the permissions of the commands. `give`
// writes what that process reads, and `take` receives what it writes after an answer of the same name as
// the operation. When `stop` closes, the process finds the end of what it reads, undoes and ends.
func (s *server) operate(r request, stop <-chan struct{}, give func(io.Writer), take func(reply, *bufio.Reader) (reply, error)) reply {
	line, _ := json.Marshal(r)
	stdin, toStdin, err := os.Pipe()
	if err != nil {
		return failed("error", err)
	}
	defer toStdin.Close()
	defer stdin.Close()
	fromStdout, stdout, err := os.Pipe()
	if err != nil {
		return failed("error", err)
	}
	defer fromStdout.Close()
	defer stdout.Close()
	s.mu.Lock()
	if s.groups[filesGroup] == nil {
		if err := s.createGroup(filesGroup); err != nil {
			s.mu.Unlock()
			return failed("denied", err)
		}
	}
	g := s.groups[filesGroup]
	s.mu.Unlock()
	work := order{Argv: []string{"/proc/self/exe", "file", string(line)}, Cwd: "/", User: s.user}
	_, ended := g.ask(work, int(stdin.Fd()), int(stdout.Fd()), syscall.Stderr)
	stdin.Close()
	stdout.Close()

	finished := make(chan struct{})
	defer close(finished)
	go func() {
		select {
		case <-stop:
			toStdin.Close()
			fromStdout.Close()
		case <-finished:
		}
	}()
	go func() {
		if give != nil {
			give(toStdin)
		}
		toStdin.Close()
	}()
	var answer reply
	from := bufio.NewReader(fromStdout)
	line, err = from.ReadBytes('\n')
	if err == nil {
		err = json.Unmarshal(line, &answer)
	}
	if err == nil && answer.Kind == r.Op && take != nil {
		answer, err = take(answer, from)
	}
	fromStdout.Close()
	select {
	case e := <-ended:
		if e.NotStarted != "" {
			err = errors.New(e.NotStarted)
		} else if e.ExitCode != 0 && err == nil {
			err = fmt.Errorf("the operation ended with %d", e.ExitCode)
		}
	case <-g.gone:
		err = errors.New("the operation was ended by the system")
	}
	if err != nil {
		return failed("denied", err)
	}
	return answer
}

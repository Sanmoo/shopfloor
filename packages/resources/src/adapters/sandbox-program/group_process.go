package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
)

// groupProcess is the first process of a group. Every process that the commands leave without a parent becomes its child.
type groupProcess struct {
	results *json.Encoder
	// Why no command can start here, or nil.
	broken error

	mu sync.Mutex
	// Of the commands that did not end, by process.
	running map[int]int
	// The session of each command, by order, while something of it exists.
	sessions map[int]int
}

func beGroup(root string) error {
	// The server is protected from the lack of memory, and this value is inherited. It fails without privilege, as in the tests.
	os.WriteFile("/proc/self/oom_score_adj", []byte("0"), 0)
	connection, err := net.FileConn(os.Stdin)
	if err != nil {
		return err
	}
	link := connection.(*net.UnixConn)
	g := &groupProcess{results: json.NewEncoder(link), running: map[int]int{}, sessions: map[int]int{}}
	// Linux spares the first process only from a signal that it does not handle, and Go handles them all:
	// without this, a command that signals its parent would end the group.
	signals := make(chan os.Signal, 1)
	signal.Notify(signals, syscall.SIGCHLD, syscall.SIGHUP, syscall.SIGINT, syscall.SIGQUIT, syscall.SIGTERM)
	g.broken = isolateMounts(root)
	go func() {
		for range signals {
			g.reap()
		}
	}()
	reader := &ordersReader{link: link}
	orders := json.NewDecoder(reader)
	for {
		var o order
		// The server ended, and the group ends with it.
		if err := orders.Decode(&o); errors.Is(err, io.EOF) {
			return nil
		} else if err != nil {
			return err
		}
		if o.Kill != 0 {
			go g.kill(o)
			continue
		}
		g.start(o, reader.files[:3])
		reader.files = reader.files[3:]
	}
}

func (g *groupProcess) start(o order, files []int) {
	defer func() {
		for _, file := range files {
			syscall.Close(file)
		}
	}()
	g.mu.Lock()
	defer g.mu.Unlock()
	pid, err := g.fork(o, files)
	if err != nil {
		g.results.Encode(result{Number: o.Number, NotStarted: err.Error()})
		return
	}
	g.running[pid] = o.Number
	g.sessions[o.Number] = pid
}

func (g *groupProcess) fork(o order, files []int) (int, error) {
	if g.broken != nil {
		return 0, g.broken
	}
	path := o.Argv[0]
	if !strings.Contains(path, "/") {
		var err error
		if path, err = exec.LookPath(path); err != nil {
			return 0, err
		}
	}
	pid, err := syscall.ForkExec(path, o.Argv, &syscall.ProcAttr{
		Dir:   o.Cwd,
		Env:   os.Environ(),
		Files: []uintptr{uintptr(files[0]), uintptr(files[1]), uintptr(files[2])},
		Sys:   &syscall.SysProcAttr{Setsid: true, Credential: o.User.credential()},
	})
	if err != nil {
		return 0, fmt.Errorf("start %s in %s: %w", o.Argv[0], o.Cwd, err)
	}
	return pid, nil
}

func (g *groupProcess) reap() {
	g.mu.Lock()
	defer g.mu.Unlock()
	reaped := false
	for {
		var status syscall.WaitStatus
		pid, err := syscall.Wait4(-1, &status, syscall.WNOHANG, nil)
		if err != nil || pid == 0 {
			break
		}
		reaped = true
		number, isCommand := g.running[pid]
		if !isCommand {
			continue
		}
		delete(g.running, pid)
		code := status.ExitStatus()
		if status.Signaled() {
			code = 128 + int(status.Signal())
		}
		g.results.Encode(result{Number: number, ExitCode: code})
	}
	if !reaped {
		return
	}
	// Linux may give the number of an empty session to another process, which a late `kill` would reach.
	alive := processGroupsBySession()
	for number, session := range g.sessions {
		if len(alive[session]) == 0 {
			delete(g.sessions, number)
		}
	}
}

func (g *groupProcess) kill(o order) {
	for g.signalSession(o.Kill) {
		time.Sleep(time.Millisecond)
	}
	g.mu.Lock()
	defer g.mu.Unlock()
	g.results.Encode(result{Number: o.Number})
}

// signalSession says if something of the session was still there.
func (g *groupProcess) signalSession(command int) bool {
	g.mu.Lock()
	defer g.mu.Unlock()
	session, known := g.sessions[command]
	if !known {
		return false
	}
	processGroups := processGroupsBySession()[session]
	for processGroup := range processGroups {
		// Linux signals the whole process group at once: a process of it cannot escape by starting another.
		syscall.Kill(-processGroup, syscall.SIGKILL)
	}
	return len(processGroups) > 0
}

// processGroupsBySession says what exists in the group, without the processes that only wait to be
// reaped. One that ends between the list and its own reading may have started another, which the list
// does not have: then it reads everything again.
func processGroupsBySession() map[int]map[int]bool {
	ended := map[string]bool{}
	for {
		found, isComplete := map[int]map[int]bool{}, true
		files, _ := filepath.Glob("/proc/[0-9]*/stat")
		if len(files) == 0 {
			// Blind, it could say that something ended when it did not. To end the whole group is the truth.
			os.Exit(1)
		}
		for _, file := range files {
			processGroup, session, isAlive := readStat(file)
			if !isAlive {
				isComplete = isComplete && ended[file]
				ended[file] = true
				continue
			}
			if found[session] == nil {
				found[session] = map[int]bool{}
			}
			found[session][processGroup] = true
		}
		if isComplete {
			return found
		}
	}
}

func readStat(file string) (processGroup, session int, isAlive bool) {
	stat, err := os.ReadFile(file)
	if err != nil {
		return 0, 0, false
	}
	// The name, in parentheses, may have anything. After it come the state, the parent, the process group and the session.
	fields := strings.Fields(string(stat[bytes.LastIndexByte(stat, ')')+1:]))
	processGroup, _ = strconv.Atoi(fields[2])
	session, _ = strconv.Atoi(fields[3])
	// Its first thread may have ended while others go on: only alone it is waiting to be reaped.
	return processGroup, session, fields[0] != "Z" || fields[17] != "1"
}

// ordersReader reads the orders, and keeps the files that came with them, in the same sequence.
type ordersReader struct {
	link  *net.UnixConn
	files []int
}

func (r *ordersReader) Read(p []byte) (int, error) {
	rights := make([]byte, syscall.CmsgSpace(3*4))
	n, size, _, _, err := r.link.ReadMsgUnix(p, rights)
	if err != nil {
		return n, err
	}
	messages, err := syscall.ParseSocketControlMessage(rights[:size])
	if err != nil {
		return n, err
	}
	for _, message := range messages {
		files, err := syscall.ParseUnixRights(&message)
		if err != nil {
			return n, err
		}
		r.files = append(r.files, files...)
	}
	return n, nil
}

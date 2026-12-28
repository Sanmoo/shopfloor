package main

import (
	"encoding/json"
	"net"
	"os"
	"os/exec"
	"sync"
	"syscall"
)

// group is what the server knows of a group: its first process, which is this same program in a new
// namespace of processes. When that process ends, Linux ends everything in the namespace first.
type group struct {
	process *exec.Cmd
	link    *net.UnixConn
	// Closed when nothing of the group exists.
	gone chan struct{}
	// Somebody asked for its end. The lock of the server protects it.
	ending bool

	mu      sync.Mutex
	last    int
	waiting map[int]chan<- result
}

// order goes from the server to the group: start a command, with the three files that come along, or kill the
// session of the command that the order `Kill` started.
type order struct {
	Number int
	Kill   int
	Argv   []string
	Cwd    string
	// Null: the one of the server.
	User *user
}

// result is the only answer to an order: the command ended, did not start, or was killed.
type result struct {
	Number     int
	ExitCode   int
	NotStarted string
}

// newGroup starts a group. Its commands have this environment.
func newGroup(root string, env []string) (*group, error) {
	pair, err := syscall.Socketpair(syscall.AF_UNIX, syscall.SOCK_STREAM|syscall.SOCK_CLOEXEC, 0)
	if err != nil {
		return nil, err
	}
	ours, theirs := os.NewFile(uintptr(pair[0]), "group"), os.NewFile(uintptr(pair[1]), "server")
	defer ours.Close()
	defer theirs.Close()
	link, err := net.FileConn(ours)
	if err != nil {
		return nil, err
	}
	process := exec.Command("/proc/self/exe", "group", "--root", root)
	process.Env, process.Stdin, process.Stderr = env, theirs, os.Stderr
	process.SysProcAttr = &syscall.SysProcAttr{Cloneflags: syscall.CLONE_NEWPID | syscall.CLONE_NEWNS}
	if err := process.Start(); err != nil {
		link.Close()
		return nil, err
	}
	return &group{process: process, link: link.(*net.UnixConn), gone: make(chan struct{}), waiting: map[int]chan<- result{}}, nil
}

// receive delivers the results, and returns when nothing of the group exists.
func (g *group) receive() {
	results := json.NewDecoder(g.link)
	for {
		var r result
		if results.Decode(&r) != nil {
			break
		}
		g.mu.Lock()
		g.waiting[r.Number] <- r
		delete(g.waiting, r.Number)
		g.mu.Unlock()
	}
	// The status says nothing: a group ends by being killed.
	g.process.Wait()
	g.link.Close()
}

// ask sends an order. If the group ends first, no result comes: the caller also waits for `gone`.
func (g *group) ask(o order, files ...int) (int, <-chan result) {
	g.mu.Lock()
	defer g.mu.Unlock()
	g.last++
	o.Number = g.last
	answer := make(chan result, 1)
	g.waiting[o.Number] = answer
	line, _ := json.Marshal(o)
	var rights []byte
	if len(files) > 0 {
		rights = syscall.UnixRights(files...)
	}
	n, _, err := g.link.WriteMsgUnix(line, rights, nil)
	if err == nil {
		_, err = g.link.Write(line[n:])
	}
	if err != nil {
		// Without this order, the group is of no use: `gone` answers whoever waits.
		g.process.Process.Kill()
	}
	return o.Number, answer
}

// kill returns when nothing of the session of that command exists.
func (g *group) kill(command int) {
	_, killed := g.ask(order{Kill: command})
	select {
	case <-killed:
	case <-g.gone:
	}
}

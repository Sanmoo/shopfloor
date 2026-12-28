package main

import (
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"os/exec"
	"syscall"
	"time"
)

// serve leaves a watcher running, apart from who called it, and returns when the socket accepts.
func serve(socket, root, resource string) error {
	// What the two write has nobody to read it later. The file has no name: it goes away with them.
	log, err := os.CreateTemp("", "factory-sandbox-")
	if err != nil {
		return err
	}
	defer log.Close()
	if err := os.Remove(log.Name()); err != nil {
		return err
	}
	watcher := exec.Command("/proc/self/exe", "serve", "--socket", socket, "--root", root, "--resource", resource)
	watcher.Stderr = log
	watcher.SysProcAttr = &syscall.SysProcAttr{Setsid: true}
	if err := watcher.Start(); err != nil {
		return err
	}
	ended := make(chan error, 1)
	go func() { ended <- watcher.Wait() }()
	for limit := time.After(30 * time.Second); !accepts(socket); {
		select {
		case err := <-ended:
			if err != nil {
				why, _ := io.ReadAll(io.NewSectionReader(log, 0, 64<<10))
				return fmt.Errorf("the server did not start: %w\n%s", err, why)
			}
			// Another watcher is there already: its server accepts, or is on the way.
		case <-limit:
			return errors.New("the server did not start in 30 seconds")
		case <-time.After(10 * time.Millisecond):
		}
	}
	return nil
}

func accepts(socket string) bool {
	connection, err := net.Dial("unix", socket)
	if err != nil {
		return false
	}
	connection.Close()
	return true
}

// watch keeps one server running. It starts another only when nothing of the previous one exists:
// that is how the new one can say that a command of the previous one runs no more.
func watch(socket, root, resource string) error {
	// It fails without privilege, as in the tests.
	os.WriteFile("/proc/self/oom_score_adj", []byte("-1000"), 0)
	lock, err := os.OpenFile(socket+".lock", os.O_RDWR|os.O_CREATE, 0o600)
	if err != nil {
		return err
	}
	defer lock.Close()
	if err := syscall.Flock(int(lock.Fd()), syscall.LOCK_EX|syscall.LOCK_NB); err != nil {
		if errors.Is(err, syscall.EWOULDBLOCK) {
			return nil
		}
		return err
	}
	// The groups of a server that ended become its children.
	const setChildSubreaper = 36
	if _, _, failure := syscall.RawSyscall(syscall.SYS_PRCTL, setChildSubreaper, 1, 0); failure != 0 {
		return failure
	}
	for {
		server := exec.Command("/proc/self/exe", "server", "--socket", socket, "--root", root, "--resource", resource)
		server.Stderr = os.Stderr
		// The server ends when this closes, which is when the watcher ends.
		if _, err := server.StdinPipe(); err != nil {
			return err
		}
		err := server.Run()
		for {
			if _, gone := syscall.Wait4(-1, nil, 0, nil); gone == syscall.ECHILD {
				break
			}
		}
		// It ended by itself, because it cannot serve: another one could not either.
		if server.ProcessState == nil || server.ProcessState.ExitCode() == 1 {
			return err
		}
		time.Sleep(second)
	}
}

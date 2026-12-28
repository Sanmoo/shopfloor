package main

import (
	"bufio"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"time"
)

const dockerSocket = "/run/docker.sock"

// startDocker returns when it is known if the image has a Docker daemon. If it has, the rest goes on by
// itself: what fails there leaves the sandbox without Docker, and the verification of the image says so.
func (s *server) startDocker() error {
	stdin, toStdin, err := os.Pipe()
	if err != nil {
		return err
	}
	defer stdin.Close()
	fromStdout, stdout, err := os.Pipe()
	if err != nil {
		return err
	}
	defer stdout.Close()
	output, toOutput, err := newCapture(maxDetailBytes)
	if err != nil {
		return err
	}
	defer toOutput.Close()
	g, err := newGroup(s.root, s.env)
	if err != nil {
		return err
	}
	go g.receive()
	runner, _ := json.Marshal(s.user)
	_, ended := g.ask(order{Argv: []string{"/proc/self/exe", "docker", string(runner)}, Cwd: "/"}, int(stdin.Fd()), int(stdout.Fd()), int(toOutput.Fd()))
	stdout.Close()
	if _, err := fromStdout.Read(make([]byte, 1)); err != nil {
		toStdin.Close()
		g.process.Process.Kill()
		// A daemon that is there and does not serve leaves the reason.
		if output.settle(); output.total > 0 {
			s.daemon = output
		}
		close(s.docker)
		return nil
	}
	s.daemon = output
	// From here on, the group ends only with the server.
	go func() {
		endDaemons()
		toStdin.Close()
		if (<-ended).ExitCode == 0 {
			close(s.answers)
		}
	}()
	go func() {
		select {
		case <-s.answers:
		case <-time.After(60 * second):
		}
		close(s.docker)
	}()
	return nil
}

// beDocker runs in the group of the daemon, as root. It writes something if there is a daemon, waits for
// the end of stdin, and ends when the daemon answers. What the two say goes to stderr.
func beDocker(line string) error {
	var runner *user
	if err := json.Unmarshal([]byte(line), &runner); err != nil {
		return err
	}
	path, folders, err := findDaemon(runner)
	if path == "" {
		return err
	}
	fmt.Println(path)
	io.Copy(io.Discard, os.Stdin)
	// An earlier server may have fallen. In a new namespace the numbers of the processes repeat, and the daemon would find its old one alive.
	for _, left := range []string{"/run/docker.pid", "/run/docker", "/run/containerd"} {
		if err := os.RemoveAll(left); err != nil {
			return err
		}
	}
	// By itself, the daemon gives the socket to the group `docker`, if the image has it.
	daemon := exec.Command(path, "-H", "unix://"+dockerSocket)
	// Another variable of the image could name a library or a folder of the agent.
	daemon.Env = []string{"PATH=" + strings.Join(folders, ":")}
	daemon.Stdout, daemon.Stderr = os.Stderr, os.Stderr
	if err := daemon.Start(); err != nil {
		return err
	}
	for !daemonAnswers() {
		time.Sleep(second / 20)
	}
	return nil
}

// daemonAnswers asks, because to accept is not enough: a daemon listens before it knows if it can start.
func daemonAnswers() bool {
	connection, err := net.Dial("unix", dockerSocket)
	if err != nil {
		return false
	}
	defer connection.Close()
	io.WriteString(connection, "GET /_ping HTTP/1.1\r\nHost: docker\r\nConnection: close\r\n\r\n")
	line, _ := bufio.NewReader(connection).ReadString('\n')
	return strings.HasPrefix(line, "HTTP/1.1 200 ")
}

// findDaemon gives the daemon and the folders of its PATH. The daemon is root: what the user of the image
// can change is not used. An error says why a daemon that is there does not serve.
func findDaemon(runner *user) (daemon string, folders []string, err error) {
	for _, folder := range []string{"/usr/local/sbin", "/usr/local/bin", "/usr/sbin", "/usr/bin", "/sbin", "/bin"} {
		found, missing := exec.LookPath(folder + "/dockerd")
		if refused := runner.cannotChangeUnder(folder, 1, map[string]bool{}); refused != nil {
			if missing == nil {
				err = errors.Join(err, refused)
			}
			continue
		}
		folders = append(folders, folder)
		if daemon == "" && missing == nil {
			daemon = found
		}
	}
	if daemon == "" {
		return "", nil, err
	}
	// What it and its containerd run and read whatever the PATH is.
	seen := map[string]bool{}
	for _, folder := range []string{"/etc/docker", "/etc/containerd", "/etc/cdi", "/opt/containerd", "/usr/local/libexec/docker", "/usr/libexec/docker", "/usr/local/lib/docker", "/usr/lib/docker"} {
		if err := runner.cannotChangeUnder(folder, everyLevel, seen); err != nil {
			return "", nil, err
		}
	}
	// It may have millions of files: only the first level is checked.
	if err := runner.cannotChangeUnder("/var/lib/docker", 1, seen); err != nil {
		return "", nil, err
	}
	// In Debian, all can write in /run/lock, which is of no use to the daemon.
	if err := runner.cannotChange("/run"); err != nil {
		return "", nil, err
	}
	return daemon, folders, nil
}

// endDaemons ends the daemon that the provider may have started in the machine.
func endDaemons() {
	folders, _ := filepath.Glob("/proc/[0-9]*")
	for _, folder := range folders {
		pid, _ := strconv.Atoi(filepath.Base(folder))
		// It holds the process, and not the number, which may pass to another.
		daemon, err := os.FindProcess(pid)
		if err != nil || !isDaemon(folder) {
			continue
		}
		for _, signal := range []syscall.Signal{syscall.SIGTERM, syscall.SIGKILL} {
			daemon.Signal(signal)
			for limit := time.Now().Add(15 * second); isDaemon(folder) && time.Now().Before(limit); {
				time.Sleep(second / 20)
			}
		}
	}
}

func isDaemon(process string) bool {
	name, _ := os.ReadFile(process + "/comm")
	_, _, isAlive := readStat(process + "/stat")
	return string(name) == "dockerd\n" && isAlive
}

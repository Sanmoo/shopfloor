package main

import (
	"bufio"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"os/signal"
	"reflect"
	"strings"
	"syscall"
	"testing"
	"time"
)

// beDaemon is a Docker daemon that runs no container. As the real one, it does not start if an earlier one
// left its number of process. It listens at once, and answers
// from the moment when /gate exists. With /broken, it falls instead.
func beDaemon() {
	if os.Args[1] == "stubborn" {
		signal.Ignore(syscall.SIGTERM)
	}
	if os.Args[1] == "stubborn" || os.Args[1] == "provider" {
		time.Sleep(time.Hour)
	}
	if !reflect.DeepEqual(os.Args[1:], []string{"-H", "unix:///run/docker.sock"}) {
		os.Exit(1)
	}
	os.Mkdir("/run", 0o755)
	for _, left := range []string{"/run/docker.pid", "/run/docker", "/run/containerd"} {
		if err := os.Mkdir(left, 0o755); err != nil {
			os.Exit(1)
		}
	}
	os.WriteFile("/daemon-environment", []byte(strings.Join(os.Environ(), "\n")), 0o644)
	fmt.Fprintln(os.Stderr, "starting")
	os.Remove("/run/docker.sock")
	listener, err := net.Listen("unix", "/run/docker.sock")
	if err != nil {
		os.Exit(1)
	}
	if exists("/broken") {
		listener.Accept()
		os.Exit(1)
	}
	for !exists("/gate") {
		time.Sleep(second / 20)
	}
	for {
		if connection, err := listener.Accept(); err == nil {
			http.ReadRequest(bufio.NewReader(connection))
			io.WriteString(connection, "HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nOK")
			connection.Close()
		}
	}
}

const daemon = "dockerd -H unix:///run/docker.sock"

// install puts the daemon in the root.
func (m *machine) install(folder string) {
	m.t.Helper()
	m.sh("cd %s; mkdir -p .%[2]s; touch .%[2]s/dockerd; mount --bind %[3]s .%[2]s/dockerd", m.root, folder, m.program)
}

var ready = reply{Kind: "ready", Ready: &Ready{Version: "development", Resource: new("r1")}}

func (m *machine) hello() reply { return m.ask(request{Op: "hello"}) }

func TestDockerLivesAsLongAsTheServer(t *testing.T) {
	t.Parallel()
	// The PATH of the image does not have the folder of the daemon.
	m := withImage(t, "1000:1001")
	m.install("/usr/local/sbin")
	m.serve()
	expect(t, m.hello(), reply{Kind: "running"})
	eventually(t, func() bool { return m.isAlive("/usr/local/sbin/" + daemon) })
	expect(t, m.hello(), reply{Kind: "running"})
	m.write("gate", "")
	eventually(t, func() bool { return m.hello().Kind == "ready" })
	expect(t, m.hello(), ready)

	expect(t, m.ask(shell("c1", "g1", "test -S /run/docker.sock")), finished(0, "", ""))
	expect(t, m.ask(end("g1")), reply{Kind: "ended"})
	if !m.isAlive("/usr/local/sbin/" + daemon) {
		t.Error("it ended with a group")
	}

	// The server falls, and leaves /run/docker.pid.
	must(t, os.Remove(m.root+"/gate"))
	m.restartServer()
	expect(t, m.hello(), reply{Kind: "running"})
	m.write("gate", "")
	eventually(t, func() bool { return m.hello().Kind == "ready" })
	if !m.isAlive("/usr/local/sbin/" + daemon) {
		t.Error("it did not start again")
	}
	// A loaded machine may take long once, but not always.
	eventually(t, func() bool {
		began := time.Now()
		m.restartServer()
		eventually(t, func() bool { return m.hello().Kind == "ready" })
		return time.Since(began) < 60*second
	})
}

func TestDockerThatNeverAccepts(t *testing.T) {
	t.Parallel()
	m := newMachine(t)
	m.install("/usr/local/sbin")
	provider := m.provider()
	m.serve()
	// A loaded machine may take long once, but not always.
	eventually(t, func() bool {
		// To end them takes longer than the 60 seconds, which count from the start of the server.
		m.sh("for n in $(seq 20); do %s stubborn & done", provider)
		began := time.Now()
		m.restartServer()
		eventually(t, func() bool { return m.hello().Kind == "ready" })
		waited := time.Since(began)
		if waited < 60*second {
			t.Errorf("it waited only %s", waited)
		}
		return waited < 180*second
	})
}

// provider is a daemon out of the root, which the provider of the sandbox would start.
func (m *machine) provider() string {
	m.t.Helper()
	path := m.root + "/../dockerd"
	m.sh("ln -s %s %s", m.program, path)
	return path
}

func TestTheDockerThatTheProviderStartedEnds(t *testing.T) {
	t.Parallel()
	m := newMachine(t)
	m.install("/usr/local/bin")
	m.write("gate", "")
	provider := m.provider()
	m.sh("%[1]s provider & %[1]s stubborn & setsid sleep 9999 &", provider)
	eventually(t, func() bool { return m.isAlive(provider+" provider") && m.isAlive(provider+" stubborn") })
	m.serve()
	eventually(t, func() bool { return m.hello().Kind == "ready" })
	if m.isAlive(provider+" provider") || m.isAlive(provider+" stubborn") {
		t.Errorf("a daemon of the provider is alive: %v", m.processes())
	}
	if !m.isAlive("/usr/local/bin/"+daemon) || !m.isAlive("sleep 9999") {
		t.Errorf("something else ended: %v", m.processes())
	}
}

// The server, which is root, starts again after a fall, and what the agent left waits for it.
func TestTheAgentCannotBecomeRootThroughDocker(t *testing.T) {
	for _, of := range []struct{ name, prepare, plant string }{
		{"a folder of the PATH of the image", "mkdir -p go/bin; chmod 777 go/bin", "cp /tmp/fake /go/bin/dockerd"},
		{"a folder that it can change", "chmod 777 usr/local/bin", "cp /tmp/fake /usr/local/bin/dockerd"},
		{"a folder that it can put in the place of another", "chown 1000 usr/local", "cd /usr/local; mv bin old; mkdir bin; cp /tmp/fake bin/dockerd"},
		{"a file of its own", "install -m 755 -o 1000 /dev/null usr/local/bin/dockerd", "cp /tmp/fake /usr/local/bin/dockerd"},
		{"a file of its group", "install -m 775 -g 2000 /dev/null usr/local/bin/dockerd", "cp /tmp/fake /usr/local/bin/dockerd"},
		{"a file open to all", "install -m 777 /dev/null usr/local/bin/dockerd", "cp /tmp/fake /usr/local/bin/dockerd"},
		{"a link to a file of its own", "ln -s ../../../workspace/dockerd usr/local/bin/dockerd", "cp /tmp/fake /workspace/dockerd"},
	} {
		t.Run(of.name, func(t *testing.T) {
			t.Parallel()
			m := withImage(t, "1000:1001")
			m.sh("cd %s; %s", m.root, of.prepare)
			m.serve()
			same(t, m.said("printf '#!/bin/sh\nid -u > /tmp/became\n' > /tmp/fake; chmod 755 /tmp/fake; "+of.plant), "")
			m.restartServer()
			eventually(t, func() bool { return m.hello().Kind == "ready" })
			same(t, m.said("cat /tmp/became"), "cat: /tmp/became: No such file or directory\n")
		})
	}
}

// What the daemon runs and reads by itself is also of root.
func TestTheDaemonDoesNotUseWhatTheAgentCanChange(t *testing.T) {
	t.Parallel()
	m := withImage(t, "1000:1001")
	m.install("/usr/local/sbin")
	// The agent changes a program of /usr/local/bin, which is also /sbin. In /bin there is only a shell.
	m.sh(`cd %s; ln -s /nowhere usr/local/sbin/dangling; ln -sfn usr/local/bin sbin; rm bin; mkdir bin; cp /bin/sh bin
		mkdir usr/local/lib; echo > usr/local/lib/tool; chown 1000 usr/local/lib/tool; ln -s ../lib/tool usr/local/bin/containerd`, m.root)
	m.write("gate", "")
	m.serve()
	eventually(t, func() bool { return m.hello().Kind == "ready" })
	// Neither the variables of the image, like LD_PRELOAD, nor the folder with a program of the agent.
	// What this machine has in /usr may be open to all, as in the ones of the Actions.
	same(t, m.said("sed 's,:/usr/s*bin,,g' /daemon-environment"), "PATH=/usr/local/sbin:/bin")

	// A link that leads to itself, in a folder that is not used, takes nothing from the others.
	m.sh("ln -s a-loop %s/usr/local/bin/a-loop", m.root)
	m.restartServer()
	eventually(t, func() bool { return m.hello().Kind == "ready" })
	if !m.isAlive("/usr/local/sbin/" + daemon) {
		t.Error("it did not start")
	}
}

func TestTheDaemonDoesNotStartIfTheAgentCanChangeWhatItReads(t *testing.T) {
	t.Parallel()
	m := withImage(t, "1000:1001")
	m.install("/usr/local/sbin")
	m.write("gate", "")
	m.serve()
	for _, of := range []struct{ folder, change string }{
		{"/etc/docker", "install -o 1000 /dev/null daemon.json"},
		{"/run", "chmod 777 ."},
		{"/var/lib/docker", "install -o 1000 /dev/null engine-id"},
		{"/opt/containerd", "install -d -o 1000 bin"},
		{"/usr/local/libexec/docker", "install -d -o 1000 cli-plugins"},
		{"/usr/libexec/docker", "install -m 777 /dev/null docker-proxy"},
		{"/usr/local/lib/docker", "install -m 775 -g 2000 /dev/null docker-proxy"},
		{"/usr/lib/docker", "ln -s /workspace/docker-proxy docker-proxy; touch ../../../workspace/docker-proxy"},
		{"/etc/containerd", "install -o 1000 /dev/null config.toml"},
		{"/etc/cdi", "install -o 1000 /dev/null gpu.yaml"},
		{"/opt/containerd", "mkdir bin; install -o 1000 /dev/null bin/runc"},
		{"/etc/docker", "mkdir -p certs.d/registry; install -o 1000 /dev/null certs.d/registry/ca.crt"},
		{"/usr/lib/docker", "mkdir ../../../opt/plugins; install -o 1000 /dev/null ../../../opt/plugins/compose; ln -s /opt/plugins cli-plugins"},
	} {
		m.sh("cd %s; mkdir -p .%[2]s; mount -t tmpfs -o mode=755 none .%[2]s; cd .%[2]s; %s", m.root, of.folder, of.change)
		m.restartServer()
		eventually(t, func() bool { return m.hello().Kind == "ready" })
		if m.isAlive("/usr/local/sbin/" + daemon) {
			t.Errorf("it started with what the agent can change in %s", of.folder)
		}
		m.sh("umount %s%s", m.root, of.folder)
	}

	// Every image of Debian has /run/lock. A link that leads back is not followed forever.
	m.sh("cd %s; mkdir -p -m 1777 run/lock; ln -s . etc/docker/again", m.root)
	m.restartServer()
	eventually(t, func() bool { return m.isAlive("/usr/local/sbin/" + daemon) })
}

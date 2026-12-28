package main

import (
	"encoding/base64"
	"os"
	"slices"
	"strings"
	"testing"
)

func TestMalformedRequestIsAnError(t *testing.T) {
	t.Parallel()
	m := started(t)
	for _, line := range []string{
		`{"op":"hello"`,
		`{"op":"dance"}`,
		`{"op":"interrupt"}`,
		`{"op":"run","group":"g1","argv":["true"],"cwd":"/","seconds":1}`,
		`{"op":"run","id":"c1","argv":["true"],"cwd":"/","seconds":1}`,
		`{"op":"run","id":"c1","group":"g1","argv":[],"cwd":"/","seconds":1}`,
		`{"op":"run","id":"c1","group":"g1","argv":["true"],"cwd":"/","seconds":0}`,
		`{"op":"run","id":"c1","group":"g1","argv":["true"],"cwd":"/","seconds":86401}`,
		`{"op":"run","id":"c1","group":"g1","argv":["true"],"cwd":"/","seconds":1,"maxOutputBytes":131073}`,
		`{"op":"end"}`,
		`{"op":"read","maxBytes":1}`,
		`{"op":"read","path":"/f","maxBytes":262145}`,
		`{"op":"write","path":"/f","content":"` + base64.StdEncoding.EncodeToString(make([]byte, 1<<20+1)) + `"}`,
		`{"op":"split","transfer":"t1","path":"/f","maxBytes":1}`,
		`{"op":"place","transfer":"..","path":"/f"}`,
		`{"op":"forget","transfer":"a/b"}`,
	} {
		answer, err := m.send(line)
		must(t, err)
		if answer.Kind != "error" || !strings.HasPrefix(answer.Detail, "malformed request: ") {
			t.Errorf("%.100s: %+v", line, answer)
		}
	}
	expect(t, m.ask(shell("c1", "g1", "echo out")), finished(0, "out\n", ""))
}

func TestServeWithAServerAlreadyThere(t *testing.T) {
	t.Parallel()
	m := started(t)
	watcher, server := m.pid("serve"), m.pid("server")
	m.serve()
	eventually(t, func() bool {
		_, isThere := m.processes()[server]
		return isThere && slices.Equal(m.pids("serve"), []int{watcher})
	})
}

func TestServeThatCannotStartSaysWhy(t *testing.T) {
	t.Parallel()
	m := newMachine(t)
	said := m.sh("! %s serve --socket %s/missing/socket --root %s --detach", m.program, m.root, m.root)
	if !strings.Contains(said, "missing/socket.lock: no such file or directory") {
		t.Error(said)
	}
}

func TestHello(t *testing.T) {
	t.Parallel()
	m := started(t)
	want := reply{Kind: "ready", Ready: &Ready{Version: "development", Resource: new("r1")}}
	expect(t, m.ask(request{Op: "hello"}), want)
	m.restartServer()
	expect(t, m.ask(request{Op: "hello"}), want)
}

func TestCallTakesTheRequestFromTheEnvironmentOrFromAFile(t *testing.T) {
	t.Parallel()
	m := started(t)
	want := `{"kind":"stopped"}` + "\n"
	if got := m.sh(`FACTORY_REQUEST='{"op":"interrupt","id":"c1"}' %s call --socket %s`, m.program, m.socket); got != want {
		t.Error(got)
	}
	m.write("tmp/request", `{"op":"interrupt","id":"c2"}`)
	if got := m.sh(`FACTORY_REQUEST_FILE=%s/tmp/request %s call --socket %s`, m.root, m.program, m.socket); got != want {
		t.Error(got)
	}
	if _, err := os.Stat(m.root + "/tmp/request"); !os.IsNotExist(err) {
		t.Error("the file of the request is still there")
	}
}

func TestCommandThatDoesNotStart(t *testing.T) {
	t.Parallel()
	m := started(t)
	command := shell("c1", "c1", "")
	command.Single = true
	command.Argv = []string{"no-such-program"}
	want := reply{Kind: "not-started", Detail: `exec: "no-such-program": executable file not found in $PATH`}
	expect(t, m.ask(command), want)
	expect(t, m.ask(command), want)

	command = shell("c2", "g1", "echo out")
	command.Cwd = "/missing"
	expect(t, m.ask(command), reply{Kind: "not-started", Detail: "start sh in /missing: no such file or directory"})
}

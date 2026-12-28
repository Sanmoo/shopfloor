package main

import (
	"fmt"
	"os"
	"strings"
	"testing"
	"time"
)

func interrupted(stdout string) reply {
	return reply{Kind: "interrupted", Outputs: &Outputs{Stdout: []byte(stdout), Stderr: []byte{}}}
}

func interrupt(id string) request { return request{Op: "interrupt", ID: id} }

func end(group string) request { return request{Op: "end", Group: group} }

// begin starts a command, and returns when its script created /tmp/<id>.
func (m *machine) begin(id, group, script string) request {
	m.t.Helper()
	r := shell(id, group, script)
	r.WaitSeconds = 0
	expect(m.t, m.ask(r), reply{Kind: "running"})
	eventually(m.t, func() bool { return m.lines("tmp/"+id) > 0 })
	r.WaitSeconds = 500
	return r
}

func TestInterruptBeforeTheCommandArrives(t *testing.T) {
	t.Parallel()
	m := started(t)
	late := shell("c1", "g1", "echo ran >> /tmp/ran")
	expect(t, m.ask(interrupt("c1")), reply{Kind: "stopped"})
	expect(t, m.ask(late), interrupted(""))
	m.restartServer()
	expect(t, m.ask(late), interrupted(""))
	if m.lines("tmp/ran") != 0 {
		t.Error("it ran")
	}
}

func TestInterruptDuringTheCommand(t *testing.T) {
	t.Parallel()
	m := started(t)
	child, sibling := sleeper(), sleeper()
	other := m.begin("c2", "g1", "echo > /tmp/c2; "+sibling)
	command := m.begin("c1", "g1", "echo out; "+child+" & echo ran >> /tmp/c1; wait")
	eventually(t, func() bool { return m.isAlive(child) && m.isAlive(sibling) })
	expect(t, m.ask(interrupt("c1")), reply{Kind: "stopped"})
	if m.isAlive(child) {
		t.Error("its child is alive")
	}
	if !m.isAlive(sibling) {
		t.Error("the other command of the group ended")
	}
	expect(t, m.ask(command), interrupted("out\n"))
	m.restartServer()
	expect(t, m.ask(command), reply{Kind: "lost"})
	expect(t, m.ask(other), reply{Kind: "lost"})
	if ran := m.lines("tmp/c1"); ran != 1 {
		t.Errorf("ran %d times", ran)
	}
}

func TestInterruptAfterTheCommandEnded(t *testing.T) {
	t.Parallel()
	m := started(t)
	left := sleeper()
	command := shell("c1", "g1", left+" & echo ran >> /tmp/ran")
	expect(t, m.ask(command), finished(0, "", ""))
	eventually(t, func() bool { return m.isAlive(left) })
	expect(t, m.ask(interrupt("c1")), reply{Kind: "stopped"})
	if m.isAlive(left) {
		t.Error("what it left in its session is alive")
	}
	expect(t, m.ask(command), finished(0, "", ""))
	m.restartServer()
	expect(t, m.ask(command), reply{Kind: "lost"})
	if ran := m.lines("tmp/ran"); ran != 1 {
		t.Errorf("ran %d times", ran)
	}
}

func TestInterruptWhileTheCommandLeavesAnotherBehind(t *testing.T) {
	t.Parallel()
	m := started(t)
	for n := range 300 {
		left := sleeper()
		script := "(((" + left + " &) &) &) &"
		if n%2 == 0 {
			// In another process group of the same session.
			script = "timeout 9999 sh -c '" + script + "'"
		}
		command := shell(fmt.Sprintf("c%d", n), "g1", script)
		command.WaitSeconds = 0
		m.ask(command)
		time.Sleep(time.Duration(n%100) * 100 * time.Microsecond)
		expect(t, m.ask(interrupt(command.ID)), reply{Kind: "stopped"})
		if m.isAlive(left) {
			t.Errorf("the command left something alive: %s", script)
		}
	}
}

func TestLateInterruptWhenTheProcessNumberIsOfAnother(t *testing.T) {
	t.Parallel()
	m := started(t)
	number := string(m.ask(shell("c1", "g1", "printf $$")).Stdout)
	other := sleeper()
	script := fmt.Sprintf("echo $((%s - 1)) > /proc/sys/kernel/ns_last_pid; setsid %s & printf $!", number, other)
	expect(t, m.ask(shell("c2", "g1", script)), finished(0, number, ""))
	eventually(t, func() bool { return m.isAlive(other) })
	expect(t, m.ask(interrupt("c1")), reply{Kind: "stopped"})
	if !m.isAlive(other) {
		t.Error("the interrupt reached another command")
	}
}

func TestDeadlineEndsTheWholeSession(t *testing.T) {
	t.Parallel()
	m := started(t)
	child, other := sleeper(), sleeper()
	// `timeout` puts what it starts in another process group of the same session.
	command := shell("c1", "g1", fmt.Sprintf("echo out; %s & timeout 9999 %s & wait", child, other))
	command.Seconds = 25
	expect(t, m.ask(command), reply{Kind: "timed-out", Outputs: &Outputs{Stdout: []byte("out\n"), Stderr: []byte{}}})
	if m.isAlive(child) || m.isAlive(other) {
		t.Error("something of the session is alive")
	}
}

// The first thread of the program ends, and another goes on: Linux shows the process as ended.
const threadThatGoesOn = `
#include <pthread.h>
#include <stdio.h>
#include <unistd.h>
static void *work(void *path) {
	FILE *file = fopen(path, "a");
	while (fputs("ran\n", file) >= 0 && fflush(file) == 0) usleep(1000);
	return 0;
}
int main(int count, char **args) {
	pthread_t thread;
	pthread_create(&thread, 0, work, args[1]);
	pthread_exit(0);
}`

func TestAProgramWhoseFirstThreadEnded(t *testing.T) {
	t.Parallel()
	m := started(t)
	m.write("tmp/thread.c", threadThatGoesOn)
	m.sh("gcc -pthread -o %[1]s/tmp/thread %[1]s/tmp/thread.c", m.root)
	late := m.begin("c1", "g1", "exec /tmp/thread /tmp/c1")
	late.Seconds = 25
	late.ID = "c2"
	late.Argv = []string{"/tmp/thread", "/tmp/c2"}
	for _, stop := range []struct {
		file string
		ask  request
		want string
	}{{"tmp/c1", interrupt("c1"), "stopped"}, {"tmp/c2", late, "timed-out"}} {
		if got := m.ask(stop.ask).Kind; got != stop.want {
			t.Errorf("%s: %s", stop.file, got)
		}
		ran := m.lines(stop.file)
		time.Sleep(10 * second)
		if m.lines(stop.file) != ran || ran == 0 {
			t.Errorf("%s: it is still running", stop.file)
		}
	}
}

func TestEndOfAGroup(t *testing.T) {
	t.Parallel()
	m := started(t)
	detached, ignoring, grandchild, running, other := sleeper(), sleeper(), sleeper(), sleeper(), sleeper()
	m.ask(shell("c1", "g1", fmt.Sprintf("setsid %s & nohup %s & sh -c '%s & wait' &", detached, ignoring, grandchild)))
	command := m.begin("c2", "g1", "echo out; echo > /tmp/c2; "+running)
	m.ask(shell("c3", "g2", other+" &"))
	eventually(t, func() bool {
		return m.isAlive(detached) && m.isAlive(ignoring) && m.isAlive(grandchild) && m.isAlive(running) && m.isAlive(other)
	})

	expect(t, m.ask(end("g1")), reply{Kind: "ended"})
	for _, left := range []string{detached, ignoring, grandchild, running} {
		if m.isAlive(left) {
			t.Errorf("%s is alive", left)
		}
	}
	expect(t, m.ask(command), interrupted("out\n"))
	if !m.isAlive(other) {
		t.Error("the other group ended too")
	}
	expect(t, m.ask(end("g1")), reply{Kind: "ended"})
	expect(t, m.ask(end("never existed")), reply{Kind: "ended"})
}

func TestASingleGroupEndsWithItsCommand(t *testing.T) {
	t.Parallel()
	m := started(t)
	left := sleeper()
	command := shell("c1", "c1", "setsid "+left+" & until ps -A -o args= | grep -q '^"+left+"'; do :; done; echo out")
	command.Single = true
	expect(t, m.ask(command), finished(0, "out\n", ""))
	if m.isAlive(left) {
		t.Error("what it left behind is alive")
	}
}

func TestACommandCannotEndItsGroupByASignal(t *testing.T) {
	t.Parallel()
	m := started(t)
	expect(t, m.ask(shell("c1", "g1", "kill -TERM $PPID; kill -INT 1; kill -HUP 1; kill -KILL 1")), finished(0, "", ""))
	expect(t, m.ask(shell("c2", "g1", "kill -TERM $$")), finished(143, "", ""))
}

func TestServerThatFalls(t *testing.T) {
	t.Parallel()
	m := started(t)
	left := sleeper()
	command := m.begin("c1", "g1", "setsid "+left+" & echo ran >> /tmp/c1; wait")
	eventually(t, func() bool { return m.isAlive(left) })
	// A group that takes long to end holds the next server.
	group := m.pid("group")
	m.sh("kill -STOP %d", group)
	m.kill("server")
	time.Sleep(10 * second)
	if m.pid("server") != 0 {
		t.Error("another server started before the end of the group")
	}
	m.sh("kill -CONT %d", group)
	eventually(t, func() bool { return accepts(m.socket) })
	if m.isAlive(left) {
		t.Error("something of the previous server is alive")
	}
	expect(t, m.ask(command), reply{Kind: "lost"})
	if ran := m.lines("tmp/c1"); ran != 1 {
		t.Errorf("ran %d times", ran)
	}
	expect(t, m.ask(shell("c2", "g1", "echo out")), finished(0, "out\n", ""))
}

func TestWatcherThatFalls(t *testing.T) {
	t.Parallel()
	m := started(t)
	left := sleeper()
	m.begin("c1", "g1", "echo > /tmp/c1; "+left)
	eventually(t, func() bool { return m.isAlive(left) })
	m.kill("serve")
	eventually(t, func() bool { return m.pid("server") == 0 && !m.isAlive(left) })
	time.Sleep(2 * second)
	if accepts(m.socket) {
		t.Error("another server started")
	}
}

func TestAMachineThatFellInTheMiddleOfAWrite(t *testing.T) {
	t.Parallel()
	m := newMachine(t)
	must(t, os.MkdirAll(m.root+"/factory", 0o755))
	m.write("factory/commands", `{"id":"c1","interrupted":false}`+"\n"+`{"id":"c`)
	m.serve()
	expect(t, m.ask(shell("c1", "g1", "echo out")), reply{Kind: "lost"})
	expect(t, m.ask(shell("c2", "g1", "echo out")), finished(0, "out\n", ""))
	m.restartServer()
	expect(t, m.ask(shell("c2", "g1", "echo out")), reply{Kind: "lost"})
}

func TestAFullDisk(t *testing.T) {
	t.Parallel()
	m := newMachine(t)
	m.sh("mkdir %[1]s/factory; mount -t tmpfs -o size=16k none %[1]s/factory", m.root)
	m.serve()
	other := shell("other", "g1", "")
	expect(t, m.ask(other), finished(0, "", ""))
	m.sh("cat /dev/zero > %s/factory/fill 2>/dev/null || true", m.root)
	refused := shell("", "g1", "echo ran >> /tmp/ran")
	var answer reply
	// The journal still has the rest of its page: the write that does not fit in it stops in the middle.
	for n := 0; answer.Kind != "not-started"; n++ {
		if n == 20 {
			t.Fatal("no write failed")
		}
		refused.ID = fmt.Sprintf("c%d-%s", n, strings.Repeat("x", 300))
		answer = m.ask(refused)
	}
	full := "write " + m.root + "/factory/commands: no space left on device"
	expect(t, answer, reply{Kind: "not-started", Detail: full})
	expect(t, m.ask(interrupt(refused.ID)), reply{Kind: "error", Detail: full})
	ran := m.lines("tmp/ran")

	m.sh("rm %s/factory/fill", m.root)
	expect(t, m.ask(refused), answer)
	if m.lines("tmp/ran") != ran {
		t.Error("it ran after the answer that it did not start")
	}
	expect(t, m.ask(shell("after", "g1", "")), finished(0, "", ""))
	m.restartServer()
	expect(t, m.ask(other), reply{Kind: "lost"})
	expect(t, m.ask(refused), finished(0, "", ""))
}

func TestAnIdentityThatMayHaveStayedInTheFile(t *testing.T) {
	t.Parallel()
	// Neither the write nor its undoing works.
	file, err := os.Open(os.DevNull)
	must(t, err)
	defer file.Close()
	s := &server{commands: map[string]*command{}, journal: &journal{file: file}}
	if answer := s.answer(shell("c1", "g1", "")); answer.Kind != "error" {
		t.Errorf("%+v", answer)
	}
}

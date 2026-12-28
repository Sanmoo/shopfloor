package main

import (
	"encoding/json"
	"fmt"
	"net"
	"reflect"
	"sync"
	"testing"
)

func finished(code int, stdout, stderr string) reply {
	return reply{Kind: "finished", ExitCode: &code, Outputs: &Outputs{Stdout: []byte(stdout), Stderr: []byte(stderr)}}
}

func expect(t testing.TB, got, want reply) {
	t.Helper()
	if !reflect.DeepEqual(got, want) {
		t.Errorf("got %+v %+v, want %+v %+v", got, got.Outputs, want, want.Outputs)
	}
}

func TestTenEqualRequestsRunOnce(t *testing.T) {
	t.Parallel()
	m := started(t)
	command := shell("c1", "g1", "echo ran >> /tmp/ran; sleep 0.1; echo out; echo err >&2; exit 3")
	var all sync.WaitGroup
	for range 10 {
		all.Go(func() { expect(t, m.ask(command), finished(3, "out\n", "err\n")) })
	}
	all.Wait()
	if ran := m.lines("tmp/ran"); ran != 1 {
		t.Errorf("ran %d times", ran)
	}
}

func TestAnswerIsKeptForWhoLostTheConnection(t *testing.T) {
	t.Parallel()
	m := started(t)
	command := shell("c1", "g1", "echo ran >> /tmp/ran; sleep 0.1; echo out")
	line, err := json.Marshal(command)
	must(t, err)
	connection, err := net.Dial("unix", m.socket)
	must(t, err)
	fmt.Fprintf(connection, "%s\n", line)
	connection.Close()
	expect(t, m.ask(command), finished(0, "out\n", ""))
	if ran := m.lines("tmp/ran"); ran != 1 {
		t.Errorf("ran %d times", ran)
	}
}

func TestTheSameIdentityWithOtherContentDoesNotRun(t *testing.T) {
	t.Parallel()
	m := started(t)
	want := m.ask(shell("c1", "g1", "echo first"))
	expect(t, m.ask(shell("c1", "g2", "echo ran >> /tmp/ran")), want)
	if m.lines("tmp/ran") != 0 {
		t.Error("the second content ran")
	}
}

func TestTheOldestAnswerIsForgotten(t *testing.T) {
	for _, limit := range []struct {
		name   string
		script string
		fits   int
	}{
		{"after 256 answers", "echo out", 256},
		{"after 32 MiB", "head -c 131072 /dev/zero; head -c 131072 /dev/zero >&2", 128},
	} {
		t.Run(limit.name, func(t *testing.T) {
			t.Parallel()
			m := started(t)
			command := func(n int) request {
				r := shell(fmt.Sprintf("c%d", n), "g1", limit.script+"; echo >> /tmp/ran")
				r.MaxOutputBytes = maxOutputBytes
				return r
			}
			answer := m.ask(command(1))
			m.ask(command(2))
			for n := 3; n <= limit.fits; n++ {
				// To read every answer would take most of the time of the test.
				r := command(n)
				r.WaitSeconds = 0
				m.ask(r)
			}
			eventually(t, func() bool { return m.lines("tmp/ran") == limit.fits })
			expect(t, m.ask(command(1)), answer)
			m.ask(command(limit.fits + 1))
			eventually(t, func() bool { return m.ask(command(1)).Kind == "lost" })
			expect(t, m.ask(command(2)), answer)
		})
	}
}

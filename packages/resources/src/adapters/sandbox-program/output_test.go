package main

import (
	"strings"
	"testing"
)

func TestOutputKeepsTheEnd(t *testing.T) {
	t.Parallel()
	m := started(t)
	zeros := strings.Repeat("\x00", maxOutputBytes)

	command := shell("c1", "g1", "printf a; head -c 131071 /dev/zero; printf 0123456789 >&2")
	command.MaxOutputBytes = maxOutputBytes
	expect(t, m.ask(command), finished(0, "a"+zeros[1:], "0123456789"))

	command = shell("c2", "g1", "printf a; head -c 131072 /dev/zero; printf 0123456789 >&2")
	command.MaxOutputBytes = maxOutputBytes
	want := finished(0, zeros, "0123456789")
	want.OmittedStdout = 1
	expect(t, m.ask(command), want)

	command = shell("c3", "g1", "printf 0123456789; printf 0123456789 >&2")
	command.MaxOutputBytes = 9
	want = finished(0, "123456789", "123456789")
	want.OmittedStdout, want.OmittedStderr = 1, 1
	expect(t, m.ask(command), want)
}

func TestOutputThatIsNotText(t *testing.T) {
	t.Parallel()
	m := started(t)
	expect(t, m.ask(shell("c1", "g1", `printf '\377\000\303'`)), finished(0, "\xff\x00\xc3", ""))
}

func TestWhatWasLeftBehindWritesWithoutHoldingTheAnswer(t *testing.T) {
	t.Parallel()
	m := started(t)
	// More than a pipe holds: with nobody reading, it would stop there.
	left := "until test -e /tmp/go; do sleep 0.01; done; head -c 1000000 /dev/zero && echo >> /tmp/wrote"
	expect(t, m.ask(shell("c1", "g1", "("+left+") & echo out")), finished(0, "out\n", ""))
	m.write("tmp/go", "")
	eventually(t, func() bool { return m.lines("tmp/wrote") == 1 })
	expect(t, m.ask(shell("c1", "g1", "")), finished(0, "out\n", ""))
}

package main

import (
	"os"
	"testing"
)

func TestWithARootTheCommandsSeeItAsTheWholeMachine(t *testing.T) {
	t.Parallel()
	m := newMachine(t)
	// The image may bring a link in the place of the file of the machine.
	must(t, os.Mkdir(m.root+"/etc", 0o755))
	must(t, os.Symlink("/run/missing", m.root+"/etc/resolv.conf"))
	m.serve()
	names, err := os.ReadFile("/etc/resolv.conf")
	must(t, err)
	expect(t, m.ask(shell("c1", "g1", "cat /etc/resolv.conf")), finished(0, string(names), ""))
	expect(t, m.ask(shell("c2", "g1", "cat /factory/resource; ls /; test -c /dev/null && test -e /sys/fs/cgroup/cgroup.procs")),
		finished(0, "r1bin\ndev\netc\nfactory\nlib\nlib64\nproc\nsbin\nsys\ntmp\nusr\n", ""))
	expect(t, m.ask(shell("c3", "g1", "echo $PPID; ls -d /proc/1; ls -d /proc/$$ | wc -l")), finished(0, "1\n/proc/1\n1\n", ""))
	// Linux refuses it in a chroot.
	expect(t, m.ask(shell("c4", "g1", "unshare --user echo out")), finished(0, "out\n", ""))
}

func TestWithoutARootTheCommandsSeeTheMachine(t *testing.T) {
	t.Parallel()
	m := newMachine(t)
	// The machine of the test has no /factory, so the root of the test is the one of the machine here.
	m.sh(`mount --rbind %[1]s %[1]s; cd %[1]s; mkdir -p dev run; mount --rbind /dev dev
		touch program; mount --bind %[2]s program; mount --bind %[1]s/.. run
		chroot . /program serve --socket /run/socket --detach`, m.root, m.program)
	expect(t, m.ask(request{Op: "hello"}), reply{Kind: "ready", Ready: &Ready{Version: "development"}})
	left := sleeper()
	expect(t, m.ask(shell("c1", "g1", "test -f /program; echo $?; "+left+" &")), finished(0, "0\n", ""))
	eventually(t, func() bool { return m.isAlive(left) })
	expect(t, m.ask(interrupt("c1")), reply{Kind: "stopped"})
	if m.isAlive(left) {
		t.Error("what it left in its session is alive")
	}
}

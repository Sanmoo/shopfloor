package main

import (
	"os"
	"testing"
)

const environment = "PATH=/go/bin:/usr/bin:/bin HOME=/home/app COLOR=blue PAGER=less"

// withImage is a machine whose image has this user, who also is of the group 2000. The race detector stays on.
func withImage(t testing.TB, user string) *machine {
	t.Helper()
	m := newMachine(t)
	m.sh(`cd %[1]s; mkdir -m 0755 factory; touch factory/program; mount --bind %[2]s factory/program
		chroot --userspec=%[3]s --groups=2000 . /usr/bin/env -i %[4]s "HOSTNAME=$(uname -n)" "GORACE=$GORACE" /factory/program record
		chroot . /factory/program seal`, m.root, m.program, user, environment)
	return m
}

func TestCommandsHaveTheUserAndTheEnvironmentOfTheImage(t *testing.T) {
	t.Parallel()
	m := withImage(t, "1000:1001")
	m.serve()
	expect(t, m.ask(shell("c1", "g1", "id -u; id -g; id -G; env | sort | grep -v -e ^GORACE -e ^PWD -e ^SHLVL -e ^_=")),
		finished(0, "1000\n1001\n1001 2000\nCOLOR=blue\nGIT_PAGER=cat\nHOME=/home/app\nLANG=C.UTF-8\nPAGER=cat\nPATH=/go/bin:/usr/bin:/bin\nTERM=dumb\n", ""))
	expect(t, m.ask(shell("c2", "g1", "touch /workspace/mine && stat -c '%u %g' /workspace /workspace/mine; test -e /tmp/factory-image.json || echo sealed; ls /factory/transfers || echo refused")),
		finished(0, "1000 1001\n1000 1001\nsealed\nrefused\n", "ls: cannot open directory '/factory/transfers': Permission denied\n"))
}

func TestTheLanguageOfTheImageStays(t *testing.T) {
	t.Parallel()
	m := newMachine(t)
	must(t, os.Mkdir(m.root+"/factory", 0o755))
	m.write("factory/image.json", `{"uid":0,"gid":0,"groups":[],"env":["PATH=/usr/bin","LANG=pt_BR.UTF-8"]}`)
	m.serve()
	expect(t, m.ask(shell("c1", "g1", "id -u; echo $LANG")), finished(0, "0\npt_BR.UTF-8\n", ""))
}

func TestWithoutAnImageTheCommandsHaveTheUserAndTheEnvironmentOfTheServer(t *testing.T) {
	t.Parallel()
	m := newMachine(t)
	m.sh("COLOR=blue %s serve --socket %s --root %s --detach", m.program, m.socket, m.root)
	expect(t, m.ask(shell("c1", "g1", "id -u; echo $COLOR")), finished(0, "0\nblue\n", ""))
}

// Without this, the user would write in /factory/image.json who the commands run as.
func TestTheUserOfTheImageCannotHaveTheFolderOfTheFactory(t *testing.T) {
	t.Parallel()
	m := withImage(t, "1000:1001")
	for _, of := range []struct{ script, path string }{
		{"chown 1000 factory", "/factory"},
		{"chown 0 factory; mkdir factory/transfers; chown 1000 factory/transfers", "/factory/transfers"},
	} {
		said := m.sh(`cd %s; %s
			chroot --userspec=1000:1001 . /factory/program record; ! chroot . /factory/program seal`, m.root, of.script)
		same(t, said, "factory-sandbox: o usuário da Imagem pode alterar "+of.path+"\n")
	}
}

func TestTheHostnameOfTheImageStays(t *testing.T) {
	t.Parallel()
	m := withImage(t, "1000:1001")
	same(t, m.sh(`chroot --groups=0 %[1]s env -i HOSTNAME=0.0.0.0 /factory/program record; cat %[1]s/tmp/factory-image.json`, m.root),
		`{"uid":0,"gid":0,"groups":[0],"env":["HOSTNAME=0.0.0.0"]}`)
}

package main

import (
	"fmt"
	"strings"
	"testing"
	"time"
)

var verify = request{Op: "verify", WaitSeconds: 500}

// tool puts a program of the team before the ones of the machine.
func (m *machine) tool(name, script string) {
	m.t.Helper()
	m.sh("mkdir -p %[1]s/go/bin; cat > %[1]s/go/bin/%[2]s <<'end'\n#!/bin/sh\n%[3]s\nend\nchmod 755 %[1]s/go/bin/%[2]s", m.root, name, script)
}

// without takes a program out of the PATH of the image.
func (m *machine) without(name string) {
	m.t.Helper()
	m.sh(`cd %[1]s; mkdir tools; ln -s /usr/bin/* tools; rm tools/%[2]s; sed -i s,/usr/bin:/bin,/tools, factory/image.json`, m.root, name)
}

// verified expects that only these items are not met, each one with `<state> <found>`, and gives their details.
func (m *machine) verified(unmet map[string]string) map[string]string {
	m.t.Helper()
	report := m.ask(verify)
	details, ids := map[string]string{}, []string{}
	for _, item := range report.Items {
		ids = append(ids, item.ID)
		got, want := item.State, "met"
		if text, isUnmet := unmet[item.ID]; isUnmet {
			want = text
			if item.Found != nil {
				got += " " + *item.Found
			}
		}
		if item.Detail != nil {
			details[item.ID] = *item.Detail
		}
		if got != want {
			m.t.Errorf("%s: got %q, want %q: %s", item.ID, got, want, details[item.ID])
		}
	}
	same(m.t, report.Kind+" "+strings.Join(ids, " "), "report tmp docker workspace shell bash git")
	return details
}

func TestVerify(t *testing.T) {
	for _, of := range []struct {
		name    string
		prepare func(m *machine)
		unmet   map[string]string
		// A part of the details.
		says string
	}{
		{name: "everything", prepare: func(m *machine) {}},
		{"a sandbox without its folder", func(m *machine) { m.sh("rmdir %s/workspace", m.root) },
			map[string]string{"workspace": "missing"}, ""},
		{"folders of another user", func(m *machine) { m.sh("cd %s; chmod 755 tmp; chown 0 workspace; chmod 777 workspace", m.root) },
			map[string]string{"tmp": "failed", "workspace": "failed o dono é 0"}, "permission denied"},
		{"no shell", func(m *machine) { m.sh("cd %s; rm bin; mkdir bin", m.root) },
			map[string]string{"shell": "missing"}, ""},
		{"a tool that does nothing, and one that is not there", func(m *machine) {
			m.without("xargs")
			m.sh("cd %s; rm tools/tr; ln -s /usr/bin/true tools/tr", m.root)
		}, map[string]string{"shell": "failed sem `tr` e `xargs`"}, "xargs"},
		{"no bash", func(m *machine) { m.without("bash") }, map[string]string{"bash": "missing"}, ""},
		{"no git", func(m *machine) { m.without("git") }, map[string]string{"git": "missing"}, ""},
		{"old versions", func(m *machine) {
			m.tool("bash", `exec /usr/bin/bash -c "$(echo "$2" | sed 's/${BASH_VERSINFO\[0\]}/3/')"`)
			m.tool("git", `if test "$1" = version; then echo git version 2.46.9; else exec /usr/bin/git "$@"; fi`)
		}, map[string]string{"bash": "outdated 3." + bashMinor(t), "git": "outdated 2.46.9"}, ""},
		{"programs that only say a version", func(m *machine) {
			m.tool("bash", "echo 5.2; echo fake >&2")
			m.tool("git", "echo git version 2.99.0; echo fake >&2")
		}, map[string]string{"bash": "failed", "git": "failed"}, "fake"},
		{"a daemon that the user of the image can change", func(m *machine) {
			m.install("/usr/local/bin")
			m.sh("chmod 777 %s/usr/local/bin", m.root)
		}, map[string]string{"docker": "failed"}, "o usuário da Imagem pode alterar /usr/local/bin"},
		{"a daemon that listens, and then falls", func(m *machine) {
			m.install("/usr/local/bin")
			m.write("broken", "")
		},
			map[string]string{"docker": "failed"}, "starting"},
		{"a daemon that Linux does not run", func(m *machine) {
			m.sh("cd %s/usr/local/bin; echo '#!/nowhere/ld.so' > dockerd; chmod 755 dockerd", m.root)
		}, map[string]string{"docker": "failed"}, "dockerd: no such file or directory"},
		{"a shell that warns, as bash without the language of the image", func(m *machine) {
			m.sh("cd %s; rm bin; mkdir bin; printf '#!/usr/bin/sh\necho warning >&2\nexec /usr/bin/sh \"$@\"' > bin/sh; chmod 755 bin/sh", m.root)
		}, nil, ""},
		{"tools that write too much", func(m *machine) {
			m.tool("sort", "while echo again; do :; done")
			m.tool("tr", `head -c 20000 /dev/zero; exec /usr/bin/tr "$@"`)
		}, map[string]string{"shell": "failed sem `sort` e `tr`"}, "THREE"},
		{"a git that is there and does not run", func(m *machine) {
			m.sh("mkdir -p %[1]s/go/bin; cd %[1]s/go/bin; echo '#!/nowhere/sh' > git; chmod 755 git", m.root)
		}, map[string]string{"git": "failed"}, "start git in /factory/verify: no such file or directory"},
	} {
		t.Run(of.name, func(t *testing.T) {
			t.Parallel()
			m := withImage(t, "1000:1001")
			of.prepare(m)
			m.serve()
			if details := fmt.Sprint(m.verified(of.unmet)); !strings.Contains(details, of.says) {
				t.Errorf("%q does not say %q", details, of.says)
			}
		})
	}
}

func TestVerifyWithADaemonThatAnswers(t *testing.T) {
	t.Parallel()
	m := withImage(t, "1000:1001")
	m.install("/usr/local/bin")
	m.write("gate", "")
	m.serve()
	m.verified(nil)
	same(t, m.said("ls -A /workspace; ls /factory"), "commands\nimage.json\nprogram\nresource\ntransfers\n")
}

func TestADaemonThatAnswersAfterTheCommandsWereLetGo(t *testing.T) {
	t.Parallel()
	m := withImage(t, "1000:1001")
	m.install("/usr/local/bin")
	m.tool("bash", `echo > /tmp/verifying; exec /usr/bin/bash "$@"`)
	m.serve()
	eventually(t, func() bool { return m.hello().Kind == "ready" })
	first := verify
	first.WaitSeconds = 0
	expect(t, m.ask(first), reply{Kind: "running"})
	eventually(t, func() bool { return exists(m.root + "/tmp/verifying") })
	m.write("gate", "")
	m.verified(map[string]string{"docker": "failed"})
}

func TestAnItemThatHangsDoesNotHoldTheOthers(t *testing.T) {
	t.Parallel()
	m := withImage(t, "1000:1001")
	left := sleeper()
	m.tool("bash", fmt.Sprintf("echo started; setsid %s & sleep 9999", left))
	m.tool("sort", "sleep 9999")
	m.serve()
	first := verify
	first.WaitSeconds = 1
	expect(t, m.ask(first), reply{Kind: "running"})
	began := time.Now()
	details := m.verified(map[string]string{"bash": "failed não terminou em 60 segundos", "shell": "failed sem `sort`"})
	if waited := time.Since(began); waited > 180*second {
		t.Errorf("it took %s", waited)
	}
	same(t, details["bash"], "started\n")
	same(t, details["shell"], "sort: não terminou em 60 segundos\n")
	if m.isAlive(left) {
		t.Error("something of the item is alive")
	}
	// It is the same work.
	began = time.Now()
	m.ask(verify)
	if time.Since(began) > 30*second {
		t.Error("it verified again")
	}
}

func TestTheDetailIsTheEndOfWhatTheProgramWrote(t *testing.T) {
	t.Parallel()
	m := withImage(t, "1000:1001")
	m.tool("bash", `yes x | head -c 20000; { yes y | head -c 16380; printf '\033\377end\n'; } >&2`)
	m.serve()
	// The color and the byte that is not text are not there.
	same(t, m.verified(map[string]string{"bash": "failed"})["bash"], strings.Repeat("y\n", 8189)+"end\n")
}

func bashMinor(t testing.TB) string {
	t.Helper()
	said, err := isolated("bash", "-c", "echo ${BASH_VERSINFO[1]}").Output()
	must(t, err)
	return strings.TrimSpace(string(said))
}

// The team runs it on the image that it made, before the Factory. Only the item of what the Factory adds does not appear.
func TestVerifyFromTheCommandLine(t *testing.T) {
	t.Parallel()
	m := newMachine(t)
	m.sh("cd %s; mkdir -p etc closed home; chmod 700 closed; echo 'app:x:1000:1001::/home/app:/bin/sh' > etc/passwd; echo 'files:x:2000:other,app' > etc/group", m.root)
	m.tool("bash", "id -u; id -G; echo $HOME; exit 1")
	run := func(want, user string) string {
		return m.sh("%s PATH=/go/bin:/usr/bin:/bin %s verify --root %s --user '%s'", want, m.program, m.root, user)
	}
	said := run("!", "app")
	want := `bash: falhou
  exigido: 4.0 ou posterior, no ` + "`PATH`" + `
1000
1001 2000
/home/app
`
	if !strings.Contains(said, "tmp: atendido\n") || !strings.Contains(said, want) || strings.Contains(said, "workspace") {
		t.Error(said)
	}
	for user, want := range map[string]string{"1000:2000": "1000\n2000\n/home/app\n", "app:files": "1000\n2000\n/home/app\n", "7": "7\n0\n/\n", "": "0\n"} {
		m.sh("rm -r %s/factory", m.root)
		if said := run("!", user); !strings.Contains(said, "`PATH`\n"+want) {
			t.Errorf("%s: %s", user, said)
		}
	}
	if said := run("!", "nobody-here"); !strings.Contains(said, "não há o usuário nobody-here na Imagem") {
		t.Error(said)
	}
	m.sh("rm %s/go/bin/bash", m.root)
	same(t, run("", "app"), "tmp: atendido\ndocker: atendido\nshell: atendido\nbash: atendido\ngit: atendido\n")
}

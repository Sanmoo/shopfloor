package main

import (
	"bufio"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync/atomic"
	"syscall"
	"testing"
	"time"
)

// The program under test is the test binary itself, so that -race watches it too.
func TestMain(m *testing.M) {
	second = 20 * time.Millisecond
	if filepath.Base(os.Args[0]) == "dockerd" {
		beDaemon()
	}
	if len(os.Args) > 1 && os.Args[1] == "exchange" {
		exchange(os.Args[2], os.Args[3])
	}
	if len(os.Args) > 1 && !strings.HasPrefix(os.Args[1], "-") {
		main()
		return
	}
	// Without this, the unshare of each machine would leave a child that waits forever.
	if err := isolated("--user", "--map-root-user", "true").Run(); err != nil {
		fmt.Fprintln(os.Stderr, "this machine has no namespaces for the user:", err)
		os.Exit(1)
	}
	os.Exit(m.Run())
}

// isolated is a command in namespaces of its own. It does not get the environment of who runs the tests,
// which has credentials: a command that prints it would take them to the log.
func isolated(args ...string) *exec.Cmd {
	command := exec.Command("unshare", args...)
	command.Env = []string{"PATH=" + os.Getenv("PATH"), "HOME=" + os.Getenv("HOME")}
	return command
}

// machine is a sandbox: namespaces of its own, where the user of the test is root, and a shell as the first process.
type machine struct {
	t       testing.TB
	root    string
	socket  string
	program string
	// The /proc of the machine, seen from outside.
	proc   string
	input  io.Writer
	output *bufio.Reader
}

const prepareRoot = `
set -e
cd "$1"
mkdir proc; mount -t proc proc proc
mkdir usr; mkdir -m 1777 tmp
for folder in bin sbin lib lib64; do ln -sfn usr/$folder $folder; done
# Folders of Docker that this machine may not have, and that nobody can make in what is read-only.
mkdir -p ../usr/lib/docker ../usr/libexec/docker
mount -t overlay -o "lowerdir=$PWD/../usr:/usr" none usr
# The Docker of who runs the test must never start.
touch ../hidden
for folder in local/sbin local/bin sbin bin; do
	if test -e usr/$folder/dockerd; then mount -o bind ../hidden usr/$folder/dockerd; fi
done
mount -t tmpfs -o mode=755 none usr/local
mkdir usr/local/sbin usr/local/bin
exec sh`

func newMachine(t testing.TB) *machine {
	t.Helper()
	// Not in TMPDIR: the race detector of a command makes the same path in the root, where all can write only in /tmp.
	folder, err := os.MkdirTemp("/tmp", "sandbox-")
	must(t, err)
	program, err := os.Executable()
	must(t, err)
	m := &machine{t: t, root: folder + "/root", socket: folder + "/socket", program: program}
	must(t, os.Mkdir(m.root, 0o755))
	namespaces := []string{"--user", "--map-auto", "--map-root-user", "--mount", "--net", "--cgroup", "--pid", "--mount-proc", "--fork", "--kill-child"}
	shell := isolated(append(namespaces, "sh", "-c", prepareRoot, "sh", m.root)...)
	// A race in the server stops it, and leaves a file that fails the test.
	shell.Env = append(shell.Env, "GORACE=halt_on_error=1 atexit_sleep_ms=0 log_path="+folder+"/race")
	shell.Stderr = os.Stderr
	shell.SysProcAttr = &syscall.SysProcAttr{Setsid: true}
	input, err := shell.StdinPipe()
	must(t, err)
	output, err := shell.StdoutPipe()
	must(t, err)
	must(t, shell.Start())
	m.proc = fmt.Sprintf("/proc/%d/root%s/proc", shell.Process.Pid, m.root)
	m.input, m.output = input, bufio.NewReader(output)
	t.Cleanup(func() {
		// The shell ends with its input, and everything in the machine ends with the shell.
		input.Close()
		shell.Wait()
		races, _ := filepath.Glob(folder + "/race*")
		for _, race := range races {
			report, _ := os.ReadFile(race)
			t.Errorf("%s", report)
		}
		// What belongs to the user of the image has another owner outside.
		must(t, isolated("--user", "--map-auto", "--map-root-user", "rm", "-r", folder).Run())
	})
	return m
}

// started is a machine with the server running.
func started(t testing.TB) *machine {
	t.Helper()
	m := newMachine(t)
	m.serve()
	return m
}

func (m *machine) serve() {
	m.t.Helper()
	m.sh("%s serve --socket %s --root %s --resource r1 --detach", m.program, m.socket, m.root)
}

// sh runs a script in the machine, outside the root, and gives what it wrote.
func (m *machine) sh(script string, args ...any) string {
	m.t.Helper()
	fmt.Fprintf(m.input, "( %s\n) 2>&1; echo \"::$?\"\n", fmt.Sprintf(script, args...))
	var written strings.Builder
	for {
		line, err := m.output.ReadString('\n')
		must(m.t, err)
		if before, status, ended := strings.Cut(line, "::"); ended {
			written.WriteString(before)
			if status != "0\n" {
				m.t.Fatalf("%s: exit code %s%s", script, status, written.String())
			}
			return written.String()
		}
		written.WriteString(line)
	}
}

// ask fails the test without an answer.
func (m *machine) ask(r request) reply {
	m.t.Helper()
	line, err := json.Marshal(r)
	must(m.t, err)
	answer, err := m.send(string(line))
	must(m.t, err)
	return answer
}

func (m *machine) send(line string) (reply, error) {
	var answer reply
	connection, err := net.Dial("unix", m.socket)
	if err != nil {
		return answer, err
	}
	defer connection.Close()
	if _, err := io.WriteString(connection, line+"\n"); err != nil {
		return answer, err
	}
	return answer, json.NewDecoder(connection).Decode(&answer)
}

// kill ends the server or the watcher of this machine, as the lack of memory would.
func (m *machine) kill(subcommand string) {
	m.t.Helper()
	pid := m.pid(subcommand)
	if pid == 0 {
		m.t.Fatalf("no %s is running: %v", subcommand, m.processes())
	}
	m.sh("kill -KILL %d", pid)
}

// restartServer returns when the server that the watcher started accepts.
func (m *machine) restartServer() {
	m.t.Helper()
	previous := m.pid("server")
	m.kill("server")
	eventually(m.t, func() bool {
		_, isThere := m.processes()[previous]
		return !isThere && accepts(m.socket)
	})
}

// pids gives the processes of the program that run this subcommand.
func (m *machine) pids(subcommand string) []int {
	var found []int
	for pid, args := range m.processes() {
		if strings.HasPrefix(args, "/proc/self/exe "+subcommand+" ") {
			found = append(found, pid)
		}
	}
	return found
}

// pid is 0 when there is none.
func (m *machine) pid(subcommand string) int {
	found := m.pids(subcommand)
	if len(found) == 0 {
		return 0
	}
	// A process that the server has just created still shows the arguments of the server. Its number is higher.
	return slices.Min(found)
}

func (m *machine) write(path, content string) {
	m.t.Helper()
	must(m.t, os.WriteFile(filepath.Join(m.root, path), []byte(content), 0o644))
}

// lines counts the lines of a file of the root, which is how a command says that it ran.
func (m *machine) lines(path string) int {
	content, _ := os.ReadFile(filepath.Join(m.root, path))
	return strings.Count(string(content), "\n")
}

// shell is a request that waits for the end of the script.
func shell(id, group, script string) request {
	return request{Op: "run", ID: id, Group: group, Argv: []string{"sh", "-c", script}, Cwd: "/", Seconds: 500, MaxOutputBytes: 1000, WaitSeconds: 500}
}

var sleepers atomic.Int64

// sleeper is a command that no other has, and that sleeps for longer than any test.
func sleeper() string { return fmt.Sprintf("sleep %d", 1000+sleepers.Add(1)) }

func (m *machine) isAlive(sleeper string) bool {
	for _, args := range m.processes() {
		if args == sleeper {
			return true
		}
	}
	return false
}

// processes gives the arguments of every process of the machine. One that only waits to be reaped has none.
func (m *machine) processes() map[int]string {
	found := map[int]string{}
	folders, err := os.ReadDir(m.proc)
	must(m.t, err)
	for _, folder := range folders {
		if pid, err := strconv.Atoi(folder.Name()); err == nil {
			line, _ := os.ReadFile(filepath.Join(m.proc, folder.Name(), "cmdline"))
			found[pid] = strings.ReplaceAll(strings.TrimSuffix(string(line), "\x00"), "\x00", " ")
		}
	}
	return found
}

func eventually(t testing.TB, happened func() bool) {
	t.Helper()
	for limit := time.Now().Add(20 * time.Second); !happened(); time.Sleep(5 * time.Millisecond) {
		if time.Now().After(limit) {
			t.Fatal("it did not happen in 20 seconds")
		}
	}
}

func must(t testing.TB, err error) {
	t.Helper()
	if err != nil {
		t.Fatal(err)
	}
}

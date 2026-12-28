package main

import (
	"archive/tar"
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"net"
	"os"
	"strings"
	"testing"
)

// team is a machine with the server running, and with an image of a user that is not root.
func team(t testing.TB) *machine {
	t.Helper()
	m := withImage(t, "1000:1001")
	m.serve()
	return m
}

func write(path, content string) request {
	return request{Op: "write", Path: path, Content: []byte(content)}
}

func read(path string) request { return request{Op: "read", Path: path, MaxBytes: 1000} }

func holding(text string) reply { return reply{Kind: "read", Content: new([]byte(text))} }

// said is what a command that never fails writes, as the user of the image.
func (m *machine) said(script string) string {
	m.t.Helper()
	answer := m.ask(shell(fmt.Sprintf("said-%d", sleepers.Add(1)), "said", script))
	if answer.Outputs == nil {
		m.t.Fatalf("%s: %+v", script, answer)
	}
	return string(answer.Stdout) + string(answer.Stderr)
}

func same(t testing.TB, got, want string) {
	t.Helper()
	if got != want {
		t.Errorf("got %q, want %q", got, want)
	}
}

// denied expects the refusal without the name of the temporary file, which is never the same.
func denied(t testing.TB, got reply, why string) {
	t.Helper()
	if got.Kind != "denied" || !strings.HasSuffix(got.Detail, why) {
		t.Errorf("got %+v, want denied, with %q", got, why)
	}
}

func TestWriteAndRead(t *testing.T) {
	t.Parallel()
	m := team(t)
	expect(t, m.ask(write("/workspace/a/b/file", "one")), reply{Kind: "written"})
	expect(t, m.ask(read("/workspace/a/b/file")), holding("one"))
	same(t, m.said("stat -c '%u %g %a' /workspace/a /workspace/a/b/file; chmod 750 /workspace/a/b/file; ln -s b/file /workspace/a/link"), "1000 1001 755\n1000 1001 644\n")
	// Through a link, it is the file that changes, and it keeps its mode.
	expect(t, m.ask(write("/workspace/a/link", "")), reply{Kind: "written"})
	expect(t, m.ask(read("/workspace/a/b/file")), holding(""))
	same(t, m.said("stat -c %a /workspace/a/b/file; readlink /workspace/a/link; ls -A /workspace/a/b"), "750\nb/file\nfile\n")
}

func TestWhatCannotBeRead(t *testing.T) {
	t.Parallel()
	m := team(t)
	same(t, m.said("cd /workspace; head -c 1000 /dev/zero > fits; head -c 2000 /dev/zero > large; mkfifo pipe; ln -s /dev/zero device; ln -s /tmp/socket socket"), "")
	listener, err := net.Listen("unix", m.root+"/tmp/socket")
	must(t, err)
	defer listener.Close()
	expect(t, m.ask(read("/workspace/fits")), holding(strings.Repeat("\x00", 1000)))
	expect(t, m.ask(read("/workspace/large")), reply{Kind: "too-large", Bytes: new(int64(2000))})
	expect(t, m.ask(read("/workspace/missing")), reply{Kind: "missing"})
	for _, path := range []string{"/workspace", "/workspace/pipe", "/workspace/device", "/workspace/socket"} {
		expect(t, m.ask(read(path)), reply{Kind: "not-a-file"})
	}
	// Linux says that it has no size.
	expect(t, m.ask(request{Op: "read", Path: "/proc/cpuinfo", MaxBytes: 5}), reply{Kind: "too-large", Bytes: new(int64(6))})
}

func TestWhatTheUserOfTheImageMayNotTouch(t *testing.T) {
	t.Parallel()
	m := team(t)
	m.sh("cd %s; mkdir -m 0700 closed; echo secret > closed/file", m.root)
	expect(t, m.ask(read("/closed/file")), failed("denied", &os.PathError{Op: "open", Path: "/closed/file", Err: os.ErrPermission}))
	denied(t, m.ask(write("/closed/file", "changed")), "permission denied")
	denied(t, m.ask(write("/new", "")), "permission denied")
	expect(t, m.ask(write("/workspace/folder/file", "")), reply{Kind: "written"})
	// The last one leads to a file that has no name any more.
	same(t, m.said("cd /workspace; mkfifo pipe; ln -s pipe link; ln -s /proc/self/fd/2 nameless"), "")
	for _, path := range []string{"/workspace/folder", "/workspace/link", "/dev/stdout", "/workspace/nameless"} {
		denied(t, m.ask(write(path, "")), path+" is not a regular file")
	}
	same(t, m.said("cd /workspace; stat -c %F pipe link nameless"), "fifo\nsymbolic link\nsymbolic link\n")
	denied(t, m.ask(write("/workspace/folder/file/below", "")), "not a directory")
	same(t, m.sh("cat %[1]s/closed/file; ls %[1]s/new 2>/dev/null || true", m.root), "secret\n")
}

func TestADiskWithoutSpaceKeepsTheOldFile(t *testing.T) {
	t.Parallel()
	m := withImage(t, "1000:1001")
	m.sh("cd %s; mkdir small; mount -t tmpfs -o size=16k,mode=777 none small", m.root)
	m.serve()
	expect(t, m.ask(write("/small/file", "old")), reply{Kind: "written"})
	denied(t, m.ask(write("/small/file", strings.Repeat("x", 100_000))), "no space left on device")
	same(t, m.said("cat /small/file; ls -A /small"), "oldfile\n")
}

func TestALinkThatLeadsOutResolvesInTheRoot(t *testing.T) {
	t.Parallel()
	m := team(t)
	outside := m.outside()
	same(t, m.said(fmt.Sprintf("ln -s %[1]s /workspace/absolute; ln -s ../../../../../../../..%[1]s /workspace/relative", outside)), "")
	for _, link := range []string{"/workspace/absolute", "/workspace/relative"} {
		expect(t, m.ask(read(link+"/file")), reply{Kind: "missing"})
	}
	m.sh("mkdir -p %[1]s%[2]s; chmod 777 %[1]s%[2]s", m.root, outside)
	for _, link := range []string{"/workspace/absolute", "/workspace/relative"} {
		expect(t, m.ask(write(link+"/file", link)), reply{Kind: "written"})
		expect(t, m.ask(read(outside+"/file")), holding(link))
	}
	m.untouched()
}

// outside is a folder that is not in the root, that every user may change, with a file.
func (m *machine) outside() string {
	m.t.Helper()
	folder := strings.TrimSuffix(m.root, "root") + "outside"
	m.sh("chmod 755 %[1]s/..; mkdir -m 0777 %[2]s; echo secret > %[2]s/file; chmod 666 %[2]s/file", m.root, folder)
	return folder
}

func (m *machine) untouched() {
	m.t.Helper()
	same(m.t, m.sh("cd %s/../outside; ls -A; cat file", m.root), "file\nsecret\n")
}

func sum(content []byte) string {
	hash := sha256.Sum256(content)
	return hex.EncodeToString(hash[:])
}

// pieces is the content already in the sandbox, in pieces of 100 000 bytes, and the request to put it in the path.
func (m *machine) pieces(op, transfer, path string, content []byte) request {
	m.t.Helper()
	must(m.t, os.MkdirAll(m.root+"/factory/transfers/"+transfer, 0o755))
	for n := 0; n*100_000 < len(content); n++ {
		m.write(fmt.Sprintf("factory/transfers/%s/%d", transfer, n), string(content[n*100_000:min(len(content), (n+1)*100_000)]))
	}
	return request{Op: op, Transfer: transfer, Path: path, Bytes: int64(len(content)), SHA256: sum(content), WaitSeconds: 500}
}

func archive(t testing.TB, entries ...tar.Header) []byte {
	t.Helper()
	var written bytes.Buffer
	to := tar.NewWriter(&written)
	for _, entry := range entries {
		entry.Format = tar.FormatPAX
		must(t, to.WriteHeader(&entry))
		_, err := to.Write(bytes.Repeat([]byte("x"), int(entry.Size)))
		must(t, err)
	}
	must(t, to.Close())
	return written.Bytes()
}

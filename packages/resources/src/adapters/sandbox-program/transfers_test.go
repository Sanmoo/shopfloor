package main

import (
	"archive/tar"
	"bytes"
	"encoding/binary"
	"fmt"
	"math/rand/v2"
	"os"
	"strings"
	"syscall"
	"testing"
)

// noise is a content in which no piece is equal to another.
func noise(size int) []byte {
	bytes := make([]byte, size)
	rand.NewChaCha8([32]byte{}).Read(bytes)
	return bytes
}

func TestPlace(t *testing.T) {
	t.Parallel()
	m := team(t)
	first := m.pieces("place", "t1", "/workspace/new/file", noise(250_000))
	expect(t, m.ask(first), reply{Kind: "placed"})
	expect(t, m.ask(first), reply{Kind: "placed"})
	same(t, m.said("cd /workspace/new; sha256sum < file; stat -c '%u %g %a' file; ls -A"), first.SHA256+"  -\n1000 1001 644\nfile\n")

	wrong := m.pieces("place", "t2", first.Path, noise(1000))
	wrong.SHA256 = first.SHA256
	expect(t, m.ask(wrong), reply{Kind: "mismatch"})
	short := m.pieces("place", "t3", first.Path, noise(150_000))
	must(t, os.Remove(m.root+"/factory/transfers/t3/1"))
	expect(t, m.ask(short), reply{Kind: "mismatch"})
	same(t, m.said("cd /workspace/new; sha256sum < file; ls -A"), first.SHA256+"  -\nfile\n")

	closed := m.pieces("place", "t4", "/closed", noise(10_000_000))
	denied(t, m.ask(closed), "permission denied")
	expect(t, m.ask(m.pieces("place", "t5", "/workspace/empty", nil)), reply{Kind: "placed"})
	same(t, m.sh("ls %s/factory/transfers", m.root), "")
}

func TestUnpack(t *testing.T) {
	t.Parallel()
	m := team(t)
	long := strings.Repeat(strings.Repeat("d", 200)+"/", 5) + strings.Repeat("f", 19)
	entries := []tar.Header{
		{Typeflag: tar.TypeDir, Name: "sub/", Mode: 0o755},
		{Typeflag: tar.TypeReg, Name: "sub/run", Mode: 0o755, Size: 3},
		{Typeflag: tar.TypeReg, Name: "file", Mode: 0o644, Size: 100_000},
	}
	for end := 201; end < len(long); end += 201 {
		entries = append(entries, tar.Header{Typeflag: tar.TypeDir, Name: long[:end], Mode: 0o755})
	}
	entries = append(entries, tar.Header{Typeflag: tar.TypeReg, Name: long, Mode: 0o644, Size: 1})
	folder := m.pieces("unpack", "t1", "/workspace/inputs/one", archive(t, entries...))
	expect(t, m.ask(folder), reply{Kind: "placed"})
	want := "1000 1001 755 .\n1000 1001 644 ./file\n1000 1001 755 ./sub\n1000 1001 755 ./sub/run\n"
	same(t, m.said("cd /workspace/inputs/one; stat -c '%u %g %a %n' . ./file ./sub ./sub/run; cat sub/run; wc -c < file; cat "+long), want+"xxx100000\nx")

	// What is already there stays, and the content is not even read.
	expect(t, m.ask(request{Op: "unpack", Transfer: "t2", Path: folder.Path, WaitSeconds: 500}), reply{Kind: "placed"})
	same(t, m.said("ls -A /workspace/inputs /workspace/inputs/one | grep -v ddd"), "/workspace/inputs:\none\n\n/workspace/inputs/one:\nfile\nsub\n")
}

func TestUnpackThatLeavesNothing(t *testing.T) {
	t.Parallel()
	m := team(t)
	file := tar.Header{Typeflag: tar.TypeReg, Name: "file", Mode: 0o644, Size: 100_000}
	for _, refused := range []struct {
		name  string
		entry tar.Header
		why   string
	}{
		{"symbolic", tar.Header{Typeflag: tar.TypeSymlink, Name: "link", Linkname: "file"}, "link: only folders and files are accepted"},
		{"hard", tar.Header{Typeflag: tar.TypeLink, Name: "link", Linkname: "file"}, "link: only folders and files are accepted"},
		{"above", tar.Header{Typeflag: tar.TypeReg, Name: "../above", Mode: 0o644}, "path escapes from parent"},
	} {
		denied(t, m.ask(m.pieces("unpack", refused.name, "/workspace/inputs/one", archive(t, file, refused.entry))), refused.why)
	}
	cut := m.pieces("unpack", "cut", "/workspace/inputs/one", archive(t, file, file))
	must(t, os.Remove(m.root+"/factory/transfers/cut/1"))
	expect(t, m.ask(cut), reply{Kind: "mismatch"})
	same(t, m.said("ls -A /workspace /workspace/inputs"), "/workspace:\ninputs\n\n/workspace/inputs:\n")
}

func TestSplit(t *testing.T) {
	t.Parallel()
	m := team(t)
	whole := noise(250_000)
	expect(t, m.ask(m.pieces("place", "t1", "/workspace/file", whole)), reply{Kind: "placed"})
	split := request{Op: "split", Transfer: "t2", Path: "/workspace/file", MaxBytes: 250_000, PieceBytes: 100_000, WaitSeconds: 500}
	want := reply{Kind: "split", Pieces: new(3), Bytes: new(int64(250_000)), SHA256: sum(whole)}
	expect(t, m.ask(split), want)
	expect(t, m.ask(split), want)
	var joined []byte
	for _, name := range []string{"0", "1", "2"} {
		piece, err := os.ReadFile(m.root + "/factory/transfers/t2/" + name)
		must(t, err)
		joined = append(joined, piece...)
	}
	if !bytes.Equal(joined, whole) {
		t.Error("the pieces are not the file")
	}
	expect(t, m.ask(request{Op: "forget", Transfer: "t2"}), reply{Kind: "forgotten"})
	expect(t, m.ask(split), reply{Kind: "forgotten"})

	split.Transfer, split.MaxBytes = "t3", 249_999
	expect(t, m.ask(split), reply{Kind: "too-large", Bytes: new(int64(250_000))})
	// Linux says that it has no size.
	split.Transfer, split.Path, split.MaxBytes = "t5", "/proc/cpuinfo", 5
	expect(t, m.ask(split), reply{Kind: "too-large", Bytes: new(int64(6))})
	split.Transfer, split.Path = "t4", "/workspace/missing"
	expect(t, m.ask(split), reply{Kind: "missing"})
	same(t, m.sh("ls %s/factory/transfers", m.root), "")
}

func TestForgetInTheMiddleOfATransfer(t *testing.T) {
	t.Parallel()
	m := team(t)
	whole := archive(t, tar.Header{Typeflag: tar.TypeReg, Name: "file", Mode: 0o644, Size: 150_000})
	place := m.pieces("place", "t1", "/workspace/file", whole)
	unpack := m.pieces("unpack", "t2", "/workspace/folder", whole)
	for _, waiting := range []request{place, unpack} {
		// The second piece never comes: the operation stays in the middle.
		second := m.root + "/factory/transfers/" + waiting.Transfer + "/1"
		must(t, os.Remove(second))
		m.sh("mkfifo %s", second)
		waiting.WaitSeconds = 1
		expect(t, m.ask(waiting), reply{Kind: "running"})
		eventually(t, func() bool { return m.said("ls -A /workspace") != "" })
		expect(t, m.ask(request{Op: "forget", Transfer: waiting.Transfer}), reply{Kind: "forgotten"})
		same(t, m.said("ls -A /workspace"), "")
		expect(t, m.ask(waiting), reply{Kind: "forgotten"})
	}

	same(t, m.said("truncate -s 1T /workspace/large"), "")
	split := request{Op: "split", Transfer: "t3", Path: "/workspace/large", MaxBytes: 1 << 40, PieceBytes: 1000}
	expect(t, m.ask(split), reply{Kind: "running"})
	eventually(t, func() bool { return exists(m.root + "/factory/transfers/t3/1") })
	expect(t, m.ask(request{Op: "forget", Transfer: "t3"}), reply{Kind: "forgotten"})

	// Before the first request of the transfer arrives.
	late := m.pieces("place", "t4", "/workspace/late", nil)
	expect(t, m.ask(request{Op: "forget", Transfer: "t4"}), reply{Kind: "forgotten"})
	expect(t, m.ask(late), reply{Kind: "forgotten"})
	same(t, m.sh("ls -A %[1]s/factory/transfers %[1]s/workspace", m.root), m.root+"/factory/transfers:\n\n"+m.root+"/workspace:\nlarge\n")
}

// Linux tells everything that happens to the name of the file. Who opened it before still has the old one.
func TestWhoReadsDuringAReplacementSeesAWholeFile(t *testing.T) {
	t.Parallel()
	m := team(t)
	expect(t, m.ask(write("/workspace/file", strings.Repeat("a", 200_000))), reply{Kind: "written"})
	watch, err := syscall.InotifyInit1(syscall.IN_CLOEXEC | syscall.IN_NONBLOCK)
	must(t, err)
	defer syscall.Close(watch)
	_, err = syscall.InotifyAddWatch(watch, m.root+"/workspace", syscall.IN_CREATE|syscall.IN_MODIFY|syscall.IN_ATTRIB|syscall.IN_DELETE|syscall.IN_MOVE)
	must(t, err)
	expect(t, m.ask(write("/workspace/file", strings.Repeat("b", 100_000))), reply{Kind: "written"})
	var happened []string
	events := make([]byte, 1<<16)
	n, err := syscall.Read(watch, events)
	must(t, err)
	for events = events[:n]; len(events) > 0; {
		mask, size := binary.NativeEndian.Uint32(events[4:]), binary.NativeEndian.Uint32(events[12:])
		if name := string(bytes.TrimRight(events[16:16+size], "\x00")); name == "file" {
			happened = append(happened, fmt.Sprintf("%#x", mask))
		}
		events = events[16+size:]
	}
	same(t, strings.Join(happened, " "), fmt.Sprintf("%#x", syscall.IN_MOVED_TO))
}

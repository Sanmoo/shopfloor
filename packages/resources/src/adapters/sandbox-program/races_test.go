package main

import (
	"archive/tar"
	"fmt"
	"os"
	"slices"
	"strings"
	"syscall"
	"testing"
	"unsafe"
)

// exchange is what the agent runs in these tests: it changes the two paths, one for the other, without a pause.
func exchange(one, other string) {
	from, _ := syscall.BytePtrFromString(one)
	to, _ := syscall.BytePtrFromString(other)
	const renameat2, atWorkingFolder, atOnce = 316, -100, 2
	for folder := atWorkingFolder; ; {
		_, _, failure := syscall.Syscall6(renameat2, uintptr(folder), uintptr(unsafe.Pointer(from)), uintptr(folder), uintptr(unsafe.Pointer(to)), atOnce, 0)
		if failure != 0 && failure != syscall.ENOENT {
			fmt.Fprintln(os.Stderr, failure)
			os.Exit(1)
		}
	}
}

// exchanging returns with the agent already changing the two paths.
func (m *machine) exchanging(one, other string) request {
	m.t.Helper()
	command := shell("exchange "+one, "agent", "")
	command.Argv, command.WaitSeconds = []string{"/factory/program", "exchange", one, other}, 0
	expect(m.t, m.ask(command), reply{Kind: "running"})
	isLink := func() bool {
		info, err := os.Lstat(m.root + one)
		return err == nil && info.Mode()&os.ModeSymlink != 0
	}
	first := isLink()
	eventually(m.t, func() bool { return isLink() != first })
	return command
}

// During every operation, the agent changes a folder of the path for a link that leads out.
func TestAPathThatChangesDuringTheOperation(t *testing.T) {
	for _, of := range []struct{ name, user, target string }{
		{"to a folder of the machine", "1000:1001", ""},
		{"to a folder of the machine, by root", "0:0", ""},
		{"to a folder of root in the sandbox", "1000:1001", "/closed"},
	} {
		t.Run(of.name, func(t *testing.T) {
			t.Parallel()
			m := withImage(t, of.user)
			outside := m.outside()
			m.sh("cd %s; mkdir -m 0700 closed; echo secret > closed/file", m.root)
			m.serve()
			if of.target == "" {
				of.target = outside
			}
			same(t, m.said("cd /workspace; mkdir spot; echo inside > spot/file; ln -s "+of.target+" link"), "")
			m.exchanging("/workspace/spot", "/workspace/link")

			folder := archive(t, tar.Header{Typeflag: tar.TypeDir, Name: "sub", Mode: 0o755}, tar.Header{Typeflag: tar.TypeReg, Name: "sub/file", Mode: 0o644, Size: 10})
			done := map[string]int{}
			isMissing := func(both [2]string) bool { return done[both[0]] == 0 || done[both[1]] == 0 }
			results := [][2]string{{"read read", "split split"}, {"write written", "place placed"}, {"unpack placed", "unpack denied"}}
			for n := 0; n < 30 || n < 1000 && slices.ContainsFunc(results, isMissing); n++ {
				got := m.ask(read("/workspace/spot/file"))
				if got.Content != nil && strings.Contains(string(*got.Content), "secret") {
					t.Fatal("it read what the link shows")
				}
				done["read "+got.Kind]++
				done["write "+m.ask(write("/workspace/spot/file", "changed")).Kind]++
				split := m.ask(request{Op: "split", Transfer: fmt.Sprintf("s%d", n), Path: "/workspace/spot/file", MaxBytes: 1000, PieceBytes: 1000, WaitSeconds: 500})
				if split.SHA256 == sum([]byte("secret\n")) {
					t.Fatal("it split what the link shows")
				}
				done["split "+split.Kind]++
				placed := m.ask(m.pieces("place", fmt.Sprintf("p%d", n), "/workspace/spot/placed", []byte("changed")))
				done["place "+placed.Kind]++
				unpacked := m.ask(m.pieces("unpack", fmt.Sprintf("u%d", n), fmt.Sprintf("/workspace/spot/new%d", n), folder))
				done["unpack "+unpacked.Kind]++
			}
			m.untouched()
			same(t, m.sh("cd %s/closed; ls -A; cat file", m.root), "file\nsecret\n")
			if slices.ContainsFunc(results, isMissing) {
				t.Errorf("the path did not change enough: %v", done)
			}
		})
	}
}

package main

import (
	"archive/tar"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"hash"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"strconv"
	"syscall"
)

var errMismatch = errors.New("mismatch")

// beFile does one operation on a path, in a process with the root and the permissions of the commands.
// The agent may change a link of the path at any moment: it leads only where the agent itself could go.
// The content comes through stdin. To stdout go the answer and, after it, what was read.
func beFile(line string) error {
	var r request
	if err := json.Unmarshal([]byte(line), &r); err != nil {
		return err
	}
	switch r.Op {
	case "place":
		return tell(place(r))
	case "unpack":
		return tell(unpack(r))
	case "writes", "owns":
		return json.NewEncoder(os.Stdout).Encode(tryFolder(r))
	}
	return send(r)
}

// tryFolder answers with the operation if the user writes in the folder and, in `owns`, is its owner.
func tryFolder(r request) reply {
	info, err := os.Stat(r.Path)
	if errors.Is(err, fs.ErrNotExist) {
		return reply{Kind: "missing"}
	}
	if err != nil {
		return failed("denied", err)
	}
	if owner := int(info.Sys().(*syscall.Stat_t).Uid); r.Op == "owns" && owner != os.Getuid() {
		return reply{Kind: "not-owner", Detail: strconv.Itoa(owner)}
	}
	file, err := os.CreateTemp(r.Path, ".factory-")
	if err != nil {
		return failed("denied", err)
	}
	defer os.Remove(file.Name())
	_, err = file.WriteString("factory")
	if err := errors.Join(err, file.Close()); err != nil {
		return failed("denied", err)
	}
	return reply{Kind: r.Op}
}

func tell(err error) error {
	answer := reply{Kind: "placed"}
	if errors.Is(err, errMismatch) {
		answer = reply{Kind: "mismatch"}
	} else if err != nil {
		answer = failed("denied", err)
	}
	return json.NewEncoder(os.Stdout).Encode(answer)
}

func send(r request) error {
	answers := json.NewEncoder(os.Stdout)
	// Without O_NONBLOCK, to open a pipe would wait for who writes to it.
	file, err := os.OpenFile(r.Path, os.O_RDONLY|syscall.O_NONBLOCK|syscall.O_NOCTTY, 0)
	switch {
	case errors.Is(err, fs.ErrNotExist):
		return answers.Encode(reply{Kind: "missing"})
	// A socket.
	case errors.Is(err, syscall.ENXIO):
		return answers.Encode(reply{Kind: "not-a-file"})
	case err != nil:
		return answers.Encode(failed("denied", err))
	}
	info, err := file.Stat()
	if err != nil {
		return err
	}
	if !info.Mode().IsRegular() {
		return answers.Encode(reply{Kind: "not-a-file"})
	}
	if info.Size() > r.MaxBytes {
		return answers.Encode(reply{Kind: "too-large", Bytes: new(info.Size())})
	}
	if err := answers.Encode(reply{Kind: r.Op}); err != nil {
		return err
	}
	// It may be growing: one byte more says so.
	_, err = io.Copy(os.Stdout, io.LimitReader(file, r.MaxBytes+1))
	return err
}

// place replaces the file at once: who reads it sees the old one or the new one.
func place(r request) error {
	path, mode := r.Path, fs.FileMode(0o644)
	// As any program that writes, it follows a link to a file, and keeps the mode.
	if info, err := os.Stat(path); err == nil {
		target, err := filepath.EvalSymlinks(path)
		// A link in /proc may lead to a file that has no name.
		if err != nil || !info.Mode().IsRegular() {
			return fmt.Errorf("%s is not a regular file", path)
		}
		path, mode = target, info.Mode().Perm()
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	file, err := os.CreateTemp(filepath.Dir(path), ".factory-")
	if err != nil {
		return err
	}
	// After the rename there is nothing to remove.
	defer os.Remove(file.Name())
	defer file.Close()
	received := &content{hash: sha256.New()}
	if _, err := io.Copy(file, received); err != nil {
		return err
	}
	if err := received.check(r); err != nil {
		return err
	}
	if err := errors.Join(file.Chmod(mode), file.Sync()); err != nil {
		return err
	}
	return os.Rename(file.Name(), path)
}

// unpack makes a folder from a tar, whole or not at all.
func unpack(r request) error {
	if exists(r.Path) {
		return nil
	}
	if err := os.MkdirAll(filepath.Dir(r.Path), 0o755); err != nil {
		return err
	}
	folder, err := os.MkdirTemp(filepath.Dir(r.Path), ".factory-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(folder)
	root, err := os.OpenRoot(folder)
	if err != nil {
		return err
	}
	defer root.Close()
	received := &content{hash: sha256.New()}
	failure := extract(received, root)
	// A content that was cut or changed also fails to extract, and what it says then means nothing.
	if err := received.check(r); err != nil {
		return err
	}
	if failure != nil {
		return failure
	}
	if err := root.Chmod(".", 0o755); err != nil {
		return err
	}
	return os.Rename(folder, r.Path)
}

func exists(path string) bool {
	_, err := os.Lstat(path)
	return err == nil
}

// extract refuses what is not a folder or a file, and a name that leaves `to`.
func extract(from io.Reader, to *os.Root) error {
	entries := tar.NewReader(from)
	for {
		entry, err := entries.Next()
		if err == io.EOF {
			return nil
		}
		if err != nil {
			return err
		}
		switch entry.Typeflag {
		case tar.TypeDir:
			err = to.MkdirAll(entry.Name, 0o755)
		case tar.TypeReg:
			err = extractFile(entries, to, entry)
		default:
			err = fmt.Errorf("%s: only folders and files are accepted", entry.Name)
		}
		if err != nil {
			return err
		}
	}
}

func extractFile(from io.Reader, to *os.Root, entry *tar.Header) error {
	file, err := to.OpenFile(entry.Name, os.O_WRONLY|os.O_CREATE|os.O_EXCL, entry.FileInfo().Mode().Perm())
	if err != nil {
		return err
	}
	_, err = io.Copy(file, from)
	return errors.Join(err, file.Close())
}

// content is what comes through stdin.
type content struct {
	hash  hash.Hash
	bytes int64
}

func (c *content) Read(p []byte) (int, error) {
	n, err := os.Stdin.Read(p)
	c.hash.Write(p[:n])
	c.bytes += int64(n)
	return n, err
}

// check reads what is left, and compares everything that came with what the request says.
func (c *content) check(want request) error {
	if _, err := io.Copy(io.Discard, c); err != nil {
		return err
	}
	if c.bytes != want.Bytes || hex.EncodeToString(c.hash.Sum(nil)) != want.SHA256 {
		return errMismatch
	}
	return nil
}

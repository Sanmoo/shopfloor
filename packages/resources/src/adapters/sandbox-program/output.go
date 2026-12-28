package main

import (
	"io"
	"os"
	"syscall"
	"time"
	"unsafe"
)

// tail keeps the last `limit` bytes of what is written to it.
type tail struct {
	limit int
	kept  []byte
	total int
}

func (t *tail) Write(p []byte) (int, error) {
	t.total += len(p)
	t.kept = append(t.kept, p...)
	if extra := len(t.kept) - t.limit; extra > 0 {
		t.kept = append(t.kept[:0], t.kept[extra:]...)
	}
	return len(p), nil
}

func (t *tail) omitted() int { return t.total - len(t.kept) }

// capture reads one output of a command.
type capture struct {
	tail
	from    *os.File
	stopped chan struct{}
}

// newCapture gives also the end that the command writes to, which the caller closes.
func newCapture(limit int) (*capture, *os.File, error) {
	from, to, err := os.Pipe()
	if err != nil {
		return nil, nil, err
	}
	c := &capture{tail: tail{limit: limit, kept: []byte{}}, from: from, stopped: make(chan struct{})}
	go func() {
		io.Copy(&c.tail, from)
		close(c.stopped)
	}()
	return c, to, nil
}

// settle ends the capture with what the pipe has now. What the command left behind may write for as
// long as it runs: that is read and thrown away, so that it never blocks.
func (c *capture) settle() {
	c.from.SetReadDeadline(time.Unix(1, 0))
	<-c.stopped
	c.from.SetReadDeadline(time.Time{})
	io.CopyN(&c.tail, c.from, pending(c.from))
	go func() {
		io.Copy(io.Discard, c.from)
		c.from.Close()
	}()
}

func pending(pipe *os.File) int64 {
	var bytes int32
	connection, err := pipe.SyscallConn()
	if err == nil {
		connection.Control(func(fd uintptr) {
			syscall.Syscall(syscall.SYS_IOCTL, fd, syscall.TIOCINQ, uintptr(unsafe.Pointer(&bytes)))
		})
	}
	return int64(bytes)
}

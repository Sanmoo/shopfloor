package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"strings"
)

const (
	maxSeconds     = 86_400
	maxOutputBytes = 131_072
	maxReadBytes   = 262_144
	maxWriteBytes  = 1 << 20
)

type request struct {
	Op             string   `json:"op"`
	ID             string   `json:"id"`
	Group          string   `json:"group"`
	Single         bool     `json:"single"`
	Argv           []string `json:"argv"`
	Cwd            string   `json:"cwd"`
	Seconds        int      `json:"seconds"`
	MaxOutputBytes int      `json:"maxOutputBytes"`
	WaitSeconds    int      `json:"waitSeconds"`
	Path           string   `json:"path"`
	MaxBytes       int64    `json:"maxBytes"`
	Content        []byte   `json:"content"`
	Transfer       string   `json:"transfer"`
	Bytes          int64    `json:"bytes"`
	SHA256         string   `json:"sha256"`
	PieceBytes     int64    `json:"pieceBytes"`
}

type reply struct {
	Kind     string  `json:"kind"`
	Detail   string  `json:"detail,omitempty"`
	ExitCode *int    `json:"exitCode,omitempty"`
	Content  *[]byte `json:"content,omitempty"`
	Pieces   *int    `json:"pieces,omitempty"`
	Bytes    *int64  `json:"bytes,omitempty"`
	SHA256   string  `json:"sha256,omitempty"`
	Items    []Item  `json:"items,omitempty"`
	*Ready
	*Outputs
}

type Ready struct {
	Version  string  `json:"version"`
	Resource *string `json:"resource"`
}

type Outputs struct {
	Stdout        []byte `json:"stdout"`
	Stderr        []byte `json:"stderr"`
	OmittedStdout int    `json:"omittedStdout"`
	OmittedStderr int    `json:"omittedStderr"`
}

func (r reply) size() int {
	if r.Outputs == nil {
		return 0
	}
	return len(r.Stdout) + len(r.Stderr)
}

func parseRequest(line []byte) (request, error) {
	var r request
	if err := json.Unmarshal(line, &r); err != nil {
		return r, fmt.Errorf("malformed request: %w", err)
	}
	switch r.Op {
	case "read", "write", "place", "unpack", "split", "forget":
		return r, checkFileRequest(r)
	}
	if (r.Op == "run" || r.Op == "interrupt") && r.ID == "" {
		return r, errors.New("malformed request: " + r.Op + " needs an id")
	}
	if r.Op == "end" && r.Group == "" {
		return r, errors.New("malformed request: end needs a group")
	}
	if r.Op == "run" && (r.Group == "" || len(r.Argv) == 0) {
		return r, errors.New("malformed request: run needs group and argv")
	}
	if r.Op == "run" && (r.Seconds < 1 || r.Seconds > maxSeconds || r.MaxOutputBytes < 0 || r.MaxOutputBytes > maxOutputBytes) {
		return r, fmt.Errorf("malformed request: seconds goes from 1 to %d, and maxOutputBytes up to %d", maxSeconds, maxOutputBytes)
	}
	return r, nil
}

func checkFileRequest(r request) error {
	isTransfer := r.Op != "read" && r.Op != "write"
	switch {
	case r.Op != "forget" && r.Path == "":
		return errors.New("malformed request: " + r.Op + " needs a path")
	case isTransfer && (r.Transfer == "" || r.Transfer == "." || r.Transfer == ".." || strings.Contains(r.Transfer, "/")):
		return errors.New("malformed request: transfer is the name of a folder")
	case r.Op == "read" && (r.MaxBytes < 0 || r.MaxBytes > maxReadBytes):
		return fmt.Errorf("malformed request: maxBytes goes up to %d", maxReadBytes)
	case r.Op == "write" && len(r.Content) > maxWriteBytes:
		return fmt.Errorf("malformed request: content goes up to %d bytes", maxWriteBytes)
	case r.Op == "split" && r.PieceBytes < 1:
		return errors.New("malformed request: pieceBytes starts at 1")
	}
	return nil
}

func failed(kind string, err error) reply { return reply{Kind: kind, Detail: err.Error()} }

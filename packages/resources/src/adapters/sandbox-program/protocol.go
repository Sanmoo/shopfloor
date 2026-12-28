package main

import (
	"encoding/json"
	"errors"
	"fmt"
)

const (
	maxSeconds     = 86_400
	maxOutputBytes = 131_072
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
}

type reply struct {
	Kind     string `json:"kind"`
	Detail   string `json:"detail,omitempty"`
	ExitCode *int   `json:"exitCode,omitempty"`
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
	if (r.Op == "run" || r.Op == "interrupt") && r.ID == "" {
		return r, errors.New("malformed request: " + r.Op + " needs an id")
	}
	if r.Op == "run" && (r.Group == "" || len(r.Argv) == 0) {
		return r, errors.New("malformed request: run needs group and argv")
	}
	if r.Op == "run" && (r.Seconds < 1 || r.Seconds > maxSeconds || r.MaxOutputBytes < 0 || r.MaxOutputBytes > maxOutputBytes) {
		return r, fmt.Errorf("malformed request: seconds goes from 1 to %d, and maxOutputBytes up to %d", maxSeconds, maxOutputBytes)
	}
	return r, nil
}

func failed(kind string, err error) reply { return reply{Kind: kind, Detail: err.Error()} }

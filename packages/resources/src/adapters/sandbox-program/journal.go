package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
)

// journal is the file of the identities that must not run again, also after a restart of the server or of the machine.
type journal struct {
	file *os.File
	size int64
}

type entry struct {
	ID string `json:"id"`
	// It was interrupted before it arrived, and never ran.
	Interrupted bool `json:"interrupted"`
}

func openJournal(path string) (*journal, []entry, error) {
	file, err := os.OpenFile(path, os.O_RDWR|os.O_CREATE|os.O_APPEND, 0o600)
	if err != nil {
		return nil, nil, err
	}
	content, err := io.ReadAll(file)
	if err != nil {
		return nil, nil, err
	}
	// A line that the fall of the machine cut is of a command that did not start.
	content = content[:bytes.LastIndexByte(content, '\n')+1]
	var entries []entry
	for line := range bytes.Lines(content) {
		var e entry
		if err := json.Unmarshal(line, &e); err != nil {
			return nil, nil, fmt.Errorf("%s: %w", path, err)
		}
		entries = append(entries, e)
	}
	j := &journal{file: file, size: int64(len(content))}
	return j, entries, file.Truncate(j.size)
}

// notRecorded is the failure of an entry that is not in the file, which any other failure does not promise.
type notRecorded struct{ error }

// add returns with the entry in the disk, or with an error.
func (j *journal) add(e entry) error {
	line, _ := json.Marshal(e)
	line = append(line, '\n')
	_, err := j.file.Write(line)
	if err == nil {
		err = j.file.Sync()
	}
	if err != nil {
		if undo := errors.Join(j.file.Truncate(j.size), j.file.Sync()); undo != nil {
			return errors.Join(err, undo)
		}
		return notRecorded{err}
	}
	j.size += int64(len(line))
	return nil
}

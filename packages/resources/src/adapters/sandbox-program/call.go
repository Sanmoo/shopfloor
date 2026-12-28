package main

import (
	"bufio"
	"fmt"
	"net"
	"os"
)

// call takes one request to the server, and writes the answer.
func call(socket string) error {
	request := []byte(os.Getenv("FACTORY_REQUEST"))
	if path := os.Getenv("FACTORY_REQUEST_FILE"); path != "" {
		var err error
		if request, err = os.ReadFile(path); err != nil {
			return err
		}
		if err := os.Remove(path); err != nil {
			return err
		}
	}
	connection, err := net.Dial("unix", socket)
	if err != nil {
		return err
	}
	defer connection.Close()
	if _, err := connection.Write(append(request, '\n')); err != nil {
		return err
	}
	answer, err := bufio.NewReader(connection).ReadBytes('\n')
	if err != nil {
		return fmt.Errorf("the server did not answer: %w", err)
	}
	_, err = os.Stdout.Write(answer)
	return err
}

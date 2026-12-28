// The program of the Factory inside a sandbox: it runs every command, and answers through a socket.
package main

import (
	"errors"
	"flag"
	"fmt"
	"os"
	"time"
)

func main() {
	if err := run(os.Args[1:]); err != nil {
		fmt.Fprintln(os.Stderr, "factory-sandbox:", err)
		os.Exit(1)
	}
}

func run(args []string) error {
	if len(args) == 0 {
		return errors.New("missing subcommand: serve, call, record, seal, idle or verify")
	}
	flags := flag.NewFlagSet(args[0], flag.ExitOnError)
	socket := flags.String("socket", "", "path of the socket of the server")
	root := flags.String("root", "", "folder that the commands see as /")
	resource := flags.String("resource", "", "identity of the Resource that this sandbox is")
	name := flags.String("user", "", "who runs the commands, as the USER of a Dockerfile says")
	detach := flags.Bool("detach", false, "leave the caller, and answer when the socket accepts")
	flags.Parse(args[1:])
	switch args[0] {
	case "serve":
		if *detach {
			return serve(*socket, *root, *resource)
		}
		return watch(*socket, *root, *resource)
	case "call":
		return call(*socket)
	case "record":
		return record()
	case "seal":
		return seal()
	case "verify":
		return verifyImage(*root, *name)
	case "idle":
		// `docker create` asks for a command, and this one has nothing to do.
		for {
			time.Sleep(time.Hour)
		}
	// The program starts these by itself.
	case "server":
		return listen(*socket, *root, *resource)
	case "group":
		return beGroup(*root)
	case "docker":
		return beDocker(flags.Arg(0))
	case "file":
		return beFile(flags.Arg(0))
	}
	return fmt.Errorf("unknown subcommand: %s", args[0])
}

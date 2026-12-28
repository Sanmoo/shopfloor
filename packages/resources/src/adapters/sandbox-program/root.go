package main

import (
	"errors"
	"fmt"
	"os"
	"syscall"
)

// isolateMounts gives the group its own /proc and, with a root, makes that folder the / of the group.
func isolateMounts(root string) error {
	if err := syscall.Mount("", "/", "", syscall.MS_REC|syscall.MS_PRIVATE, ""); err != nil {
		return fmt.Errorf("private mounts: %w", err)
	}
	if root != "" {
		return enterRoot(root)
	}
	return mountProc()
}

func mountProc() error {
	err := syscall.Mount("proc", "/proc", "proc", syscall.MS_NOSUID|syscall.MS_NODEV|syscall.MS_NOEXEC, "")
	if err != nil {
		return fmt.Errorf("mount /proc: %w", err)
	}
	return nil
}

// enterRoot uses pivot_root because Linux refuses user namespaces to a process in a chroot.
func enterRoot(root string) error {
	machine := map[string]*os.File{}
	for _, path := range []string{"/sys", "/dev", "/etc/resolv.conf"} {
		file, err := os.Open(path)
		if err != nil {
			return err
		}
		defer file.Close()
		machine[path] = file
	}
	if err := syscall.Mount(root, root, "", syscall.MS_BIND|syscall.MS_REC, ""); err != nil {
		return fmt.Errorf("mount %s: %w", root, err)
	}
	if err := os.Chdir(root); err != nil {
		return err
	}
	// The old root stays mounted over the new one until the end. From here on, a path resolves inside
	// the new root: a link that the agent left there leads nowhere else.
	if err := syscall.PivotRoot(".", "."); err != nil {
		return fmt.Errorf("pivot_root to %s: %w", root, err)
	}
	if err := furnish(machine); err != nil {
		return err
	}
	if err := syscall.Unmount(".", syscall.MNT_DETACH); err != nil {
		return fmt.Errorf("unmount the old root: %w", err)
	}
	return os.Chdir("/")
}

func furnish(machine map[string]*os.File) error {
	for _, folder := range []string{"/proc", "/sys", "/dev", "/etc"} {
		if err := os.MkdirAll(folder, 0o755); err != nil {
			return err
		}
	}
	if err := mountProc(); err != nil {
		return err
	}
	if info, err := os.Lstat("/etc/resolv.conf"); err != nil || !info.Mode().IsRegular() {
		os.Remove("/etc/resolv.conf")
		if err := os.WriteFile("/etc/resolv.conf", nil, 0o644); err != nil {
			return err
		}
	}
	for path, file := range machine {
		source := fmt.Sprintf("/proc/self/fd/%d", file.Fd())
		if err := syscall.Mount(source, path, "", syscall.MS_BIND|syscall.MS_REC, ""); err != nil {
			return fmt.Errorf("mount %s: %w", path, err)
		}
	}
	// The machine may have it in another place. If it is already here, Linux says that it is busy.
	err := syscall.Mount("cgroup2", "/sys/fs/cgroup", "cgroup2", 0, "")
	if err != nil && !errors.Is(err, syscall.EBUSY) {
		return fmt.Errorf("mount cgroup2: %w", err)
	}
	return nil
}

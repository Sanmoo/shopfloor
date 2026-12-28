package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"syscall"
)

const recorded = "/tmp/factory-image.json"

// user is who runs the commands of the team, and owns its files.
type user struct {
	UID    int   `json:"uid"`
	GID    int   `json:"gid"`
	Groups []int `json:"groups"`
}

// image is what the Dockerfile of the team says of its commands.
type image struct {
	user
	Env []string `json:"env"`
}

// record runs as a step of the construction of the image, with the user and the environment of the team.
func record() error {
	groups, err := os.Getgroups()
	if err != nil {
		return err
	}
	name, err := os.Hostname()
	if err != nil {
		return err
	}
	// A builder may give the name of the machine that constructs, which is not the one of the sandbox.
	env := slices.DeleteFunc(os.Environ(), func(v string) bool { return v == "HOSTNAME="+name })
	content, err := json.Marshal(image{user{os.Getuid(), os.Getgid(), groups}, env})
	if err != nil {
		return err
	}
	return os.WriteFile(recorded, content, 0o644)
}

// seal is the next step, as root: what `record` wrote goes to a place that only root writes.
func seal() error {
	content, err := os.ReadFile(recorded)
	if err != nil {
		return err
	}
	var i image
	if err := json.Unmarshal(content, &i); err != nil {
		return err
	}
	if err := os.WriteFile("/factory/image.json", content, 0o644); err != nil {
		return err
	}
	if err := i.cannotChangeIn("/factory"); err != nil {
		return err
	}
	if err := os.MkdirAll("/workspace", 0o755); err != nil {
		return err
	}
	if err := os.Chown("/workspace", i.UID, i.GID); err != nil {
		return err
	}
	return os.Remove(recorded)
}

// readImage gives a null user, which is the one of the server, when no image was sealed.
func readImage(folder *os.Root) (*user, []string, error) {
	var i image
	runner := &i.user
	content, err := folder.ReadFile("image.json")
	if errors.Is(err, fs.ErrNotExist) {
		runner, i.Env = nil, os.Environ()
	} else if err != nil {
		return nil, nil, err
	} else if err := json.Unmarshal(content, &i); err != nil {
		return nil, nil, err
	}
	// Of two equal names, the last one is the one that stays.
	env := append(i.Env, "TERM=dumb", "PAGER=cat", "GIT_PAGER=cat")
	if !slices.ContainsFunc(env, func(v string) bool { return strings.HasPrefix(v, "LANG=") }) {
		env = append(env, "LANG=C.UTF-8")
	}
	return runner, env, nil
}

func (u *user) credential() *syscall.Credential {
	if u == nil {
		return nil
	}
	c := &syscall.Credential{Uid: uint32(u.UID), Gid: uint32(u.GID)}
	for _, group := range u.Groups {
		c.Groups = append(c.Groups, uint32(group))
	}
	return c
}

// cannotChange is nil if the user cannot put another thing in that path: neither there, nor in a folder
// above, nor where a link of the path leads. A user that is root has nothing to gain.
func (u *user) cannotChange(path string) error {
	if u == nil || u.UID == 0 {
		return nil
	}
	if path != "/" {
		if err := u.cannotChange(filepath.Dir(path)); err != nil {
			return err
		}
	}
	info, err := os.Lstat(path)
	if errors.Is(err, fs.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	if info.Mode()&fs.ModeSymlink != 0 {
		return u.cannotChangeTarget(path)
	}
	owner := info.Sys().(*syscall.Stat_t)
	isInGroup := int(owner.Gid) == u.GID || slices.Contains(u.Groups, int(owner.Gid))
	if int(owner.Uid) == u.UID || info.Mode()&0o002 != 0 || isInGroup && info.Mode()&0o020 != 0 {
		return fmt.Errorf("o usuário da Imagem pode alterar %s", path)
	}
	return nil
}

func (u *user) cannotChangeTarget(link string) error {
	// It would never end.
	if _, err := os.Stat(link); errors.Is(err, syscall.ELOOP) {
		return err
	}
	target, err := os.Readlink(link)
	if err != nil {
		return err
	}
	if !filepath.IsAbs(target) {
		folder, err := filepath.EvalSymlinks(filepath.Dir(link))
		if err != nil {
			return err
		}
		target = filepath.Join(folder, target)
	}
	return u.cannotChange(target)
}

// cannotChangeIn is the same for a folder and for what is directly in it.
func (u *user) cannotChangeIn(folder string) error {
	if err := u.cannotChange(folder); err != nil {
		return err
	}
	entries, err := os.ReadDir(folder)
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	for _, entry := range entries {
		if err := u.cannotChange(filepath.Join(folder, entry.Name())); err != nil {
			return err
		}
	}
	return nil
}

// cannotChangeUnder is the same for a path and for all that is under it, at any level and through links.
// `seen` has the paths already checked: a link may lead back to one.
func (u *user) cannotChangeUnder(path string, seen map[string]bool) error {
	if u == nil || u.UID == 0 {
		return nil
	}
	if err := u.cannotChange(path); err != nil {
		return err
	}
	folder, err := filepath.EvalSymlinks(path)
	if errors.Is(err, fs.ErrNotExist) || seen[folder] {
		return nil
	}
	if err != nil {
		return err
	}
	seen[folder] = true
	entries, err := os.ReadDir(folder)
	if err != nil && !errors.Is(err, syscall.ENOTDIR) {
		return err
	}
	for _, entry := range entries {
		if err := u.cannotChangeUnder(filepath.Join(folder, entry.Name()), seen); err != nil {
			return err
		}
	}
	return nil
}

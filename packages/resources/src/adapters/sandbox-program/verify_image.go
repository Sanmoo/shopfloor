package main

import (
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
)

var stateNames = map[string]string{"met": "atendido", "missing": "falta", "outdated": "versão antiga", "failed": "falhou"}

// verifyImage is what the team runs on its image, without the Factory. An empty name is the user that `seal` kept, or root.
func verifyImage(root, name string) error {
	s := newServer(root)
	if err := s.open(""); err != nil {
		return err
	}
	if name != "" {
		runner, home, err := lookUser(root, name)
		if err != nil {
			return err
		}
		s.user, s.env = runner, append(s.env, "HOME="+home)
	}
	if err := s.startDocker(); err != nil {
		return err
	}
	items, err := s.report()
	if err != nil {
		return err
	}
	for _, item := range items {
		fmt.Printf("%s: %s\n", item.ID, stateNames[item.State])
		if item.State == "met" {
			continue
		}
		fmt.Printf("  exigido: %s\n", item.Required)
		if item.Found != nil {
			fmt.Printf("  encontrado: %s\n", *item.Found)
		}
		if item.Detail != nil {
			fmt.Println(strings.TrimSuffix(*item.Detail, "\n"))
		}
	}
	if slices.ContainsFunc(items, func(i Item) bool { return i.State != "met" }) {
		return errors.New("a Imagem não atende ao Contrato de ambiente")
	}
	return nil
}

// lookUser finds who the USER of a Dockerfile names, and the home, as Docker does: `user` or `user:group`,
// by name or by number. The other groups of the user only count when no group is said.
func lookUser(root, name string) (*user, string, error) {
	folder, err := os.OpenRoot(filepath.Join("/", root))
	if err != nil {
		return nil, "", err
	}
	defer folder.Close()
	name, group, hasGroup := strings.Cut(name, ":")
	u, home := user{Groups: []int{}}, "/"
	users, err := entries(folder, "etc/passwd", 7)
	if err != nil {
		return nil, "", err
	}
	if n := slices.IndexFunc(users, func(e []string) bool { return e[0] == name || e[2] == name }); n >= 0 {
		name, home = users[n][0], users[n][5]
		u.UID, _ = strconv.Atoi(users[n][2])
		u.GID, _ = strconv.Atoi(users[n][3])
	} else if u.UID, err = strconv.Atoi(name); err != nil {
		return nil, "", fmt.Errorf("não há o usuário %s na Imagem", name)
	}
	groups, err := entries(folder, "etc/group", 4)
	if err != nil {
		return nil, "", err
	}
	if !hasGroup {
		for _, e := range groups {
			if slices.Contains(strings.Split(e[3], ","), name) {
				id, _ := strconv.Atoi(e[2])
				u.Groups = append(u.Groups, id)
			}
		}
		return &u, home, nil
	}
	if n := slices.IndexFunc(groups, func(e []string) bool { return e[0] == group || e[2] == group }); n >= 0 {
		group = groups[n][2]
	}
	if u.GID, err = strconv.Atoi(group); err != nil {
		return nil, "", fmt.Errorf("não há o grupo %s na Imagem", group)
	}
	return &u, home, nil
}

// entries gives the lines of a file of users or groups. An image may not have the file.
func entries(folder *os.Root, path string, fields int) ([][]string, error) {
	content, err := folder.ReadFile(path)
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return nil, err
	}
	var found [][]string
	for line := range strings.Lines(string(content)) {
		if e := strings.Split(strings.TrimSuffix(line, "\n"), ":"); len(e) == fields {
			found = append(found, e)
		}
	}
	return found, nil
}

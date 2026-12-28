package main

import (
	"crypto/rand"
	"crypto/sha1"
	_ "embed"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"os/exec"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
	"unicode"
	"unicode/utf8"
)

const maxDetailBytes = 16 << 10

//go:embed contract.json
var contract []byte

type requirement struct {
	ID       string `json:"id"`
	Required string `json:"required"`
	// The first version that serves.
	Minimum []int `json:"minimum"`
}

// Item is what was found of a requirement. The detail is text of the image.
type Item struct {
	ID       string  `json:"id"`
	State    string  `json:"state"`
	Found    *string `json:"found"`
	Required string  `json:"required"`
	Detail   *string `json:"detail"`
}

func (s *server) verify(r request) reply {
	s.mu.Lock()
	c := s.verification
	if c == nil {
		c = newCommand()
		s.verification = c
		go func() {
			answer := reply{Kind: "report"}
			var err error
			if answer.Items, err = s.report(); err != nil {
				answer = failed("error", err)
			}
			s.mu.Lock()
			defer s.mu.Unlock()
			c.answer = answer
			close(c.done)
		}()
	}
	s.mu.Unlock()
	return s.wait(c, r.WaitSeconds)
}

// finding is the state of an item, with what was found and the output that shows why.
type finding struct{ state, found, detail string }

var met = finding{state: "met"}

// report verifies every item at the same time. A program of the image runs as a command of the team does,
// and serves only if it does what it is for: its word is not enough.
func (s *server) report() ([]Item, error) {
	var requirements []requirement
	if err := json.Unmarshal(contract, &requirements); err != nil {
		return nil, err
	}
	// The programs read `input`, which has a text that they cannot know before.
	secret := rand.Text()
	input := "two " + secret + "\none\nthree\n"
	if err := s.prepareWork(input, secret); err != nil {
		return nil, err
	}
	defer s.folder.RemoveAll("verify")
	verifiers := map[string]func(requirement) finding{
		"tmp":       func(requirement) finding { return s.verifyFolder("writes", "/tmp") },
		"workspace": func(requirement) finding { return s.verifyFolder("owns", "/workspace") },
		"docker":    func(requirement) finding { return s.verifyDocker() },
		"shell":     func(requirement) finding { return s.verifyShell(input, secret) },
		"bash":      func(r requirement) finding { return s.verifyBash(r, secret) },
		"git":       func(r requirement) finding { return s.verifyGit(r, input) },
	}
	_, unsealed := s.folder.Stat("image.json")
	requirements = slices.DeleteFunc(requirements, func(r requirement) bool {
		// The first is true if this runs, and it is `seal` that makes the folder of the other.
		return r.ID == "starts" || r.ID == "workspace" && unsealed != nil
	})
	items := make([]Item, len(requirements))
	var all sync.WaitGroup
	for n, r := range requirements {
		all.Go(func() {
			f := verifiers[r.ID](r)
			items[n] = Item{r.ID, f.state, textOrNull(f.found), r.Required, textOrNull(printable(f.detail))}
		})
	}
	all.Wait()
	return items, nil
}

// prepareWork makes a folder of the user, with the files that the programs use.
func (s *server) prepareWork(input, secret string) error {
	if err := s.folder.RemoveAll("verify"); err != nil {
		return err
	}
	if err := s.folder.MkdirAll("verify/folder", 0o755); err != nil {
		return err
	}
	for _, name := range []string{"verify/input", "verify/folder/" + secret} {
		if err := s.folder.WriteFile(name, []byte(input), 0o644); err != nil {
			return err
		}
	}
	if s.user == nil {
		return nil
	}
	return s.folder.Chown("verify", s.user.UID, s.user.GID)
}

func (s *server) verifyFolder(op, path string) finding {
	answer := s.operate(request{Op: op, Path: path}, nil, nil, nil)
	switch answer.Kind {
	case op:
		return met
	case "missing":
		return finding{state: "missing"}
	case "not-owner":
		return finding{state: "failed", found: "o dono é " + answer.Detail}
	}
	return finding{state: "failed", detail: answer.Detail}
}

func (s *server) verifyDocker() finding {
	if s.daemon == nil {
		return met
	}
	select {
	case <-s.answers:
		return met
	case <-time.After(60 * second):
	}
	s.daemon.settle()
	return finding{state: "failed", detail: string(s.daemon.kept)}
}

// tools are what the shell runs, with what each script prints.
func tools(input, secret string) []struct{ name, script, prints string } {
	return []struct{ name, script, prints string }{
		{"sh", `f() { echo "$(($1 + 1))"; }; f 1; case ab in a*) echo yes;; esac`, "2\nyes"},
		{"cat", "cat input", input},
		{"cp", `cp input copy; read -r line < copy; echo "$line"`, "two " + secret},
		{"find", "find . -name 'in*'", "./input"},
		{"grep", "grep two input", "two " + secret},
		{"head", "head -n 1 input", "two " + secret},
		{"ls", "ls folder", secret},
		{"mkdir", "mkdir -p made/deep; cd made/deep && echo yes", "yes"},
		{"mv", `echo moved > from; mv from to; read -r line < to; echo "$line"; test -e from || echo gone`, "moved\ngone"},
		{"rm", "echo > trash; rm trash; test -e trash || echo gone", "gone"},
		{"sed", "sed s/two/2/ input", strings.Replace(input, "two", "2", 1)},
		{"sort", "sort input", "one\nthree\ntwo " + secret},
		{"tail", "tail -n 1 input", "three"},
		{"test", "test -f input && ! test -d input && echo yes", "yes"},
		{"tr", "tr a-z A-Z < input", strings.ToUpper(input)},
		{"wc", "wc -l < input", "3"},
		{"xargs", `xargs /bin/sh -c 'echo "$*"' sh < input`, "two " + secret + " one three"},
	}
}

func (s *server) verifyShell(input, secret string) finding {
	mark := rand.Text()
	all := tools(input, secret)
	var script strings.Builder
	for _, tool := range all {
		fmt.Fprintf(&script, "echo %s %s\n(%s) 2>&1\n", mark, tool.name, tool.script)
	}
	answer := s.try("shell", "/bin/sh", "-c", script.String())
	printed := map[string]string{}
	last := "sh"
	for _, section := range strings.Split(string(stdout(answer)), mark+" ")[1:] {
		last, section, _ = strings.Cut(section, "\n")
		printed[last] = strings.TrimSpace(section)
	}
	if answer.Kind == "timed-out" {
		return finding{"failed", "parou em `" + last + "`", detail(answer)}
	}
	if f := unusable(answer); f != nil {
		return *f
	}
	var broken []string
	var why strings.Builder
	for _, tool := range all {
		if printed[tool.name] != strings.TrimSpace(tool.prints) {
			broken = append(broken, "`"+tool.name+"`")
			fmt.Fprintf(&why, "%s: %s\n", tool.name, printed[tool.name])
		}
	}
	if broken == nil {
		return met
	}
	return finding{"failed", "sem " + list(broken), why.String()}
}

func (s *server) verifyBash(r requirement, secret string) finding {
	// An older one has no associative array, and does not give the version in this form.
	answer := s.try("bash", "bash", "-c", `declare -A a; a[x]=`+secret+`; echo "${BASH_VERSINFO[0]}.${BASH_VERSINFO[1]} ${a[x]}"`)
	return compareVersion(r, regexp.MustCompile(`^((\d{1,4})\.(\d{1,4})) `+secret+`\n$`), answer)
}

func (s *server) verifyGit(r requirement, input string) finding {
	var said, hashed reply
	var both sync.WaitGroup
	both.Go(func() { said = s.try("git", "git", "version") })
	both.Go(func() { hashed = s.try("git hash", "git", "hash-object", "input") })
	both.Wait()
	sum := sha1.Sum(fmt.Appendf(nil, "blob %d\x00%s", len(input), input))
	if f := unusable(hashed); f != nil {
		return *f
	}
	if string(stdout(hashed)) != hex.EncodeToString(sum[:])+"\n" {
		return finding{state: "failed", detail: detail(hashed)}
	}
	return compareVersion(r, regexp.MustCompile(`^git version ((\d{1,4})\.(\d{1,4})[.\d]{0,20})`), said)
}

// compareVersion compares the version that the program printed, in the form of the pattern, with the first that serves.
func compareVersion(r requirement, form *regexp.Regexp, answer reply) finding {
	if f := unusable(answer); f != nil {
		return *f
	}
	match := form.FindStringSubmatch(string(stdout(answer)))
	if match == nil {
		return finding{state: "failed", detail: detail(answer)}
	}
	major, _ := strconv.Atoi(match[2])
	minor, _ := strconv.Atoi(match[3])
	if slices.Compare([]int{major, minor}, r.Minimum) < 0 {
		return finding{state: "outdated", found: match[1]}
	}
	return finding{state: "met", found: match[1]}
}

// try runs a program of the image, for up to 60 seconds, in a group that ends with it.
func (s *server) try(group string, argv ...string) reply {
	c := newCommand()
	s.mu.Lock()
	err := s.start(c, request{Group: "verify " + group, Single: true, Argv: argv, Cwd: "/factory/verify", Seconds: 60, MaxOutputBytes: maxDetailBytes})
	s.mu.Unlock()
	if err != nil {
		return failed("not-started", err)
	}
	return s.wait(c, maxSeconds)
}

// unusable says why the program did not get to its end, or nil.
func unusable(answer reply) *finding {
	switch answer.Kind {
	case "finished":
		return nil
	case "timed-out":
		return &finding{"failed", "não terminou em 60 segundos", detail(answer)}
	case "not-started":
		if strings.HasSuffix(answer.Detail, exec.ErrNotFound.Error()) || strings.HasSuffix(answer.Detail, syscall.ENOENT.Error()) {
			return &finding{state: "missing"}
		}
	}
	return &finding{state: "failed", detail: detail(answer)}
}

func stdout(answer reply) []byte {
	if answer.Outputs == nil {
		return nil
	}
	return answer.Stdout
}

func detail(answer reply) string {
	if answer.Outputs == nil {
		return answer.Detail
	}
	return string(answer.Stdout) + string(answer.Stderr)
}

// printable keeps the end of a text of the image, without what a terminal would obey.
func printable(text string) string {
	return strings.Map(func(r rune) rune {
		if r == '\n' || r == '\t' || unicode.IsPrint(r) && r != utf8.RuneError {
			return r
		}
		return -1
	}, text[max(0, len(text)-maxDetailBytes):])
}

func textOrNull(text string) *string {
	if text == "" {
		return nil
	}
	return &text
}

func list(names []string) string {
	last := len(names) - 1
	if last == 0 {
		return names[0]
	}
	return strings.Join(names[:last], ", ") + " e " + names[last]
}

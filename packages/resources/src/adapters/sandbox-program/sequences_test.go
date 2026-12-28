package main

import (
	"encoding/json"
	"fmt"
	"math/rand/v2"
	"net"
	"reflect"
	"strings"
	"testing"
)

// attempt is what the test knows of one identity.
type attempt struct {
	request request
	// It stays in the session of the command, and it leaves that session.
	child, detached string
	last            reply
	// A server fell after the identity arrived.
	fell bool
	// From these answers on, nothing of the session, or of the whole group, may run, and the command may not start.
	stopped, ended bool
	ran            int
}

type sequence struct {
	*machine
	random   *rand.Rand
	attempts []*attempt
	steps    []string
}

func TestRandomSequences(t *testing.T) {
	for seed := range uint64(200) {
		t.Run(fmt.Sprintf("seed %d", seed), func(t *testing.T) {
			t.Parallel()
			s := &sequence{machine: started(t), random: rand.New(rand.NewPCG(seed, 0))}
			t.Cleanup(func() {
				if t.Failed() {
					t.Logf("the steps of the seed %d:\n%s", seed, strings.Join(s.steps, "\n"))
				}
			})
			for range 5 + s.random.IntN(26) {
				s.step()
				s.check()
			}
			for _, a := range s.attempts {
				s.run(a)
			}
			s.check()
		})
	}
}

func (s *sequence) step() {
	switch n := s.random.IntN(100); {
	case n < 50:
		a := s.pick()
		a.request.WaitSeconds = s.random.IntN(2)
		s.run(a)
	case n < 65:
		a := s.pick()
		s.did("interrupt %s", a.request.ID)
		expect(s.t, s.ask(interrupt(a.request.ID)), reply{Kind: "stopped"})
		a.stopped = true
		a.ran = s.lines("tmp/" + a.request.ID)
	case n < 75:
		group := s.group()
		s.did("end %s", group)
		expect(s.t, s.ask(end(group)), reply{Kind: "ended"})
		s.over(func(a *attempt) bool { return a.request.Group == group })
	case n < 90:
		a := s.pick()
		s.did("run %s in %s, and cut the answer", a.request.ID, a.request.Group)
		s.cut(a.request)
	default:
		s.did("kill the server")
		s.restartServer()
		s.over(func(a *attempt) bool { a.fell = true; return true })
	}
}

func (s *sequence) did(step string, args ...any) {
	s.steps = append(s.steps, fmt.Sprintf(step, args...))
}

func (s *sequence) group() string { return fmt.Sprintf("g%d", s.random.IntN(3)) }

// pick gives an identity that already exists, or a new one.
func (s *sequence) pick() *attempt {
	if len(s.attempts) > 0 && s.random.IntN(2) == 0 {
		return s.attempts[s.random.IntN(len(s.attempts))]
	}
	a := &attempt{child: sleeper(), detached: sleeper()}
	id := fmt.Sprintf("c%d", len(s.attempts))
	last := []string{"wait", "sleep 0.02", "true"}[s.random.IntN(3)]
	a.request = shell(id, s.group(), fmt.Sprintf("echo ran >> /tmp/%s; echo out; %s & setsid %s & %s", id, a.child, a.detached, last))
	a.request.WaitSeconds = 0
	s.attempts = append(s.attempts, a)
	return a
}

func (s *sequence) run(a *attempt) {
	got := s.ask(a.request)
	s.did("run %s in %s: %s", a.request.ID, a.request.Group, got.Kind)
	isFirst := a.last.Kind == "" || a.last.Kind == "running"
	switch {
	case got.Kind == "lost":
		if !a.fell {
			s.t.Errorf("%s is lost, and no server fell", a.request.ID)
		}
	case !isFirst && !reflect.DeepEqual(got, a.last):
		s.t.Errorf("%s answered %+v, and then %+v", a.request.ID, a.last, got)
	}
	a.last = got
}

// cut closes the connection after the first byte of the answer.
func (s *sequence) cut(r request) {
	line, err := json.Marshal(r)
	must(s.t, err)
	connection, err := net.Dial("unix", s.socket)
	must(s.t, err)
	defer connection.Close()
	_, err = connection.Write(append(line, '\n'))
	must(s.t, err)
	_, err = connection.Read(make([]byte, 1))
	must(s.t, err)
}

func (s *sequence) over(isOver func(*attempt) bool) {
	for _, a := range s.attempts {
		if isOver(a) && !a.ended {
			a.ended = true
			a.ran = s.lines("tmp/" + a.request.ID)
		}
	}
}

func (s *sequence) check() {
	s.t.Helper()
	alive := map[string]bool{}
	for _, args := range s.processes() {
		alive[args] = true
	}
	for _, a := range s.attempts {
		ran := s.lines("tmp/" + a.request.ID)
		if ran > 1 || (a.stopped || a.ended) && ran != a.ran {
			s.t.Errorf("%s ran %d times", a.request.ID, ran)
		}
		if (a.stopped || a.ended) && alive[a.child] || a.ended && alive[a.detached] {
			s.t.Errorf("something of %s is alive", a.request.ID)
		}
	}
	if s.t.Failed() {
		s.t.FailNow()
	}
}

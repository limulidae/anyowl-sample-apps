// Package window shows an app as a page in the person's browser, with nothing to install. It opens the page, leads the person to AnyOwl until
// an AI can answer, passes questions on, and ends the app when its page is closed.
package window

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"embed"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"reflect"
	"runtime"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/limulidae/anyowl-sample-apps/apps/owl"
)

// App is what one app has of its own.
type App struct {
	Name, About string
	Page        fs.FS  // It holds index.html. What lies in shared/ is there too.
	System      string // What the AI is told to do with each text.
	Remember    bool   // A question can go on with the conversation before it.
	Web         bool   // The AI may search the web for it.
	Choose      bool   // Its person chooses the AI and model on the page, for each question.
}

//go:embed shared
var shared embed.FS

const getAnyOwl = "https://github.com/limulidae/AnyOwl/blob/main/INSTALL.md"

// What the page shows. It gets a new one each time something changes.
type state struct {
	Here    bool   `json:"here"`    // AnyOwl has run on this computer before.
	Running bool   `json:"running"` // It runs now.
	Linked  bool   `json:"linked"`  // The person has allowed the app to ask.
	Check   string `json:"check"`   // They are being asked: AnyOwl shows the same four characters.
	Open    string `json:"open"`    // The AnyOwl page, if it could not be opened for them.
	Refused bool   `json:"refused"` // They said no.
	Problem string `json:"problem"`
	Ready   bool   `json:"ready"` // An AI can answer.
	Paused  bool   `json:"paused"`
	AI      string `json:"ai"` // The one that answers.
	AIs     []ai   `json:"ais"`
	Web     bool   `json:"web"`    // The person allows the app to search the web.
	Choose  bool   `json:"choose"` // The person allows the app to choose the AI and model.
	Choice  choice `json:"choice"`
	Default choice `json:"default"` // What answers when the person has chosen nothing here.
	Get     string `json:"get"`     // Where to get AnyOwl for this computer.
}

// ai is one that the person may choose here.
type ai struct {
	ID     string      `json:"id"`
	Name   string      `json:"name"`
	Models []owl.Model `json:"models"`
	Web    bool        `json:"web"`   // It can search.
	There  bool        `json:"there"` // It is chosen in AnyOwl only, because it costs money for each question.
	Def    bool        `json:"default"`
}

// choice is what the person chose on the page. It is kept for the next time.
type choice struct {
	AI    string `json:"ai"` // None is the one that AnyOwl takes first.
	Model string `json:"model"`
	NoWeb bool   `json:"noWeb"`
}

type server struct {
	app  App
	owl  *owl.Owl
	key  string
	kept string // The file of the choice.
	stop context.CancelFunc

	mu      sync.Mutex
	now     state
	changed chan struct{}   // Closed when now changes.
	tickets map[string]bool // Each lets one browser in, once.
	pages   int             // How many pages are open.
	since   time.Time       // Since when there are none.
	asking  context.CancelFunc
}

// Run shows the app and returns when it is over.
func Run(app App) {
	log.SetFlags(0)
	folder, err := os.UserConfigDir()
	if err != nil {
		log.Fatal(err)
	}
	folder = filepath.Join(folder, app.Name)
	if err := os.MkdirAll(folder, 0o700); err != nil {
		log.Fatal(err)
	}
	running := filepath.Join(folder, "running.json")
	if address := other(running); address != "" { // It was started twice: the one that runs gets another page.
		show(address)
		return
	}
	if detach() {
		return
	}

	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		log.Fatal(err)
	}
	ctx, stop := context.WithCancel(context.Background())
	s := &server{app: app, owl: &owl.Owl{App: app.Name, About: app.About, File: filepath.Join(folder, "anyowl.token"), Web: app.Web, Choose: app.Choose}, key: rand.Text(), kept: filepath.Join(folder, "choice.json"), stop: stop,
		changed: make(chan struct{}), tickets: map[string]bool{}, since: time.Now().Add(time.Minute)} // The browser may need a while to start.
	if data, err := os.ReadFile(s.kept); err == nil {
		_ = json.Unmarshal(data, &s.now.Choice)
	}
	at := "http://" + l.Addr().String()
	data, _ := json.Marshal(first{at, s.key})
	if err := os.WriteFile(running, data, 0o600); err != nil {
		log.Fatal(err)
	}
	defer os.Remove(running)
	web := &http.Server{Handler: s.handler(), ReadHeaderTimeout: 10 * time.Second}
	go web.Serve(l)
	go s.watch(ctx)
	go onSignal(stop)
	fmt.Println(app.Name + " is open in your browser. It stops when you close its page.")
	show(at + "/?ticket=" + s.ticket())
	<-ctx.Done()
	web.Close()
}

// first is what a second start needs to know about the first.
type first struct{ At, Key string }

func other(file string) string {
	var r first
	data, err := os.ReadFile(file)
	if err != nil || json.Unmarshal(data, &r) != nil {
		return ""
	}
	q, err := http.NewRequest("POST", r.At+"/ticket", nil)
	if err != nil {
		return ""
	}
	q.Header.Set("Authorization", r.Key)
	a, err := (&http.Client{Transport: &http.Transport{Proxy: nil}, Timeout: 2 * time.Second}).Do(q)
	if err != nil {
		return ""
	}
	defer a.Body.Close()
	ticket, _ := io.ReadAll(io.LimitReader(a.Body, 100))
	if a.StatusCode != http.StatusOK {
		return ""
	}
	return r.At + "/?ticket=" + string(ticket)
}

func show(address string) {
	if err := browse(address); err != nil {
		fmt.Println("Open this address in your browser:", address)
	}
}

// ---- For the page ----

func (s *server) handler() http.Handler {
	own, _ := fs.Sub(shared, "shared")
	m := http.NewServeMux()
	m.Handle("GET /", http.FileServerFS(s.app.Page))
	m.Handle("GET /shared/", http.StripPrefix("/shared/", http.FileServerFS(own)))
	m.HandleFunc("GET /state", s.tell)
	m.HandleFunc("POST /connect", s.connect)
	m.HandleFunc("POST /ask", s.ask)
	m.HandleFunc("POST /soon", s.soon)
	m.HandleFunc("POST /choose", s.choose)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("Cache-Control", "no-store")
		h.Set("Referrer-Policy", "no-referrer")
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Content-Security-Policy", "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
		// Others may use this computer too, and any website can point its own name at this address.
		if host, _, _ := net.SplitHostPort(r.Host); host != "127.0.0.1" {
			http.Error(w, "This address is only for this computer.", http.StatusForbidden)
			return
		}
		if r.Method == "POST" && r.URL.Path == "/ticket" && s.same(r.Header.Get("Authorization")) {
			fmt.Fprint(w, s.ticket())
			return
		}
		if s.use(r.URL.Query().Get("ticket")) {
			http.SetCookie(w, &http.Cookie{Name: s.cookie(r), Value: s.key, Path: "/", HttpOnly: true, SameSite: http.SameSiteStrictMode})
			h.Set("Content-Type", "text/html; charset=utf-8")
			fmt.Fprint(w, `<!doctype html><meta http-equiv="refresh" content="0;url=/"><title></title>`)
			return
		}
		if c, err := r.Cookie(s.cookie(r)); err != nil || !s.same(c.Value) {
			http.Error(w, "Start "+s.app.Name+" again to open its page.", http.StatusForbidden)
			return
		}
		if from := r.Header.Get("Sec-Fetch-Site"); r.Method != "GET" && from != "" && from != "same-origin" {
			http.Error(w, "Requests from other sites are not allowed.", http.StatusForbidden)
			return
		}
		m.ServeHTTP(w, r)
	})
}

// cookie has the port in its name, because all apps at 127.0.0.1 share their cookies.
func (s *server) cookie(r *http.Request) string {
	_, port, _ := net.SplitHostPort(r.Host)
	return "app-" + port
}

func (s *server) same(key string) bool {
	return subtle.ConstantTimeCompare([]byte(key), []byte(s.key)) == 1
}

func (s *server) ticket() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	t := rand.Text()
	s.tickets[t] = true
	return t
}

func (s *server) use(ticket string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	ok := s.tickets[ticket]
	delete(s.tickets, ticket)
	return ok
}

// tell sends the state to the page whenever it changes. This connection also says that the page is still open.
func (s *server) tell(w http.ResponseWriter, r *http.Request) {
	s.mu.Lock()
	s.pages++
	s.mu.Unlock()
	defer func() {
		s.mu.Lock()
		s.pages--
		s.since = time.Now()
		s.mu.Unlock()
	}()
	w.Header().Set("Content-Type", "text/event-stream")
	for {
		s.mu.Lock()
		now, changed := s.now, s.changed
		s.mu.Unlock()
		data, _ := json.Marshal(now)
		if _, err := fmt.Fprintf(w, "data: %s\n\n", data); err != nil {
			return
		}
		_ = http.NewResponseController(w).Flush()
		select {
		case <-changed:
		case <-r.Context().Done():
			return
		}
	}
}

func (s *server) change(f func(*state)) {
	s.mu.Lock()
	defer s.mu.Unlock()
	was := s.now
	if f(&s.now); !reflect.DeepEqual(s.now, was) {
		close(s.changed)
		s.changed = make(chan struct{})
	}
}

// watch looks every five seconds at how AnyOwl is, and ends the app when no page has been open for a while.
func (s *server) watch(ctx context.Context) {
	for ctx.Err() == nil {
		s.mu.Lock()
		over := s.pages == 0 && time.Since(s.since) > 8*time.Second // A page that is loaded again is gone for a moment.
		s.mu.Unlock()
		if over {
			s.stop()
			return
		}
		s.look(ctx)
		time.Sleep(5 * time.Second)
	}
}

func (s *server) look(ctx context.Context) {
	next := state{Here: owl.Here(), Get: getAnyOwl + map[string]string{"windows": "#windows", "darwin": "#mac", "linux": "#linux"}[runtime.GOOS]}
	if _, err := s.owl.Address(); err == nil {
		next.Running, next.Linked = true, s.owl.Linked()
	}
	if next.Linked {
		status, err := s.owl.Status(ctx)
		switch {
		case errors.Is(err, owl.ErrUnknown): // The person disconnected the app in AnyOwl.
			s.owl.Forget()
			next.Linked = false
		case errors.Is(err, owl.ErrOff):
			next.Running = false
		}
		next.Ready, next.Paused, next.Web, next.Choose = status.Ready, status.Paused, status.Rights.Web, status.Rights.Choose
		next.Default = choice{AI: status.Default.AI, Model: status.Default.Model}
		for _, a := range status.AI {
			if a.Ready {
				// Choosable here when AnyOwl says so for this AI, or names it among the AIs this app may choose from.
				there := !a.Choose && !slices.Contains(status.Rights.AIs, a.ID) && !a.Default
				next.AIs = append(next.AIs, ai{a.ID, product(a), a.Models, a.Can.Web, there, a.Default})
			}
		}
	}
	s.change(func(now *state) {
		if next.Running {
			next.Check, next.Open = now.Check, now.Open // It may be asking for more.
		}
		if next.Running && !next.Linked {
			next.Refused, next.Problem = now.Refused, now.Problem
		}
		next.Choice = now.Choice
		next.AI = next.answers().Name
		*now = next
	})
}

// product is the name shown for an AI: the product, not the plan it is paid through.
func product(a owl.AI) string {
	switch a.ID {
	case "grok-build":
		return "Grok Build"
	case "claude", "claude-code":
		return "Claude Code"
	}
	switch a.Name {
	case "Grok":
		return "Grok Build"
	case "Claude":
		return "Claude Code"
	}
	return a.Name
}

// answers is the AI that a question goes to: the one that was chosen here, or the default, or the first.
func (now state) answers() ai {
	var first ai
	for i, a := range now.AIs {
		if a.ID == now.Choice.AI && !a.There {
			return a
		}
		if i == 0 {
			first = a
		}
	}
	for _, a := range now.AIs {
		if a.Def && !a.There {
			return a
		}
	}
	return first
}

// model is the model that a question goes to: the one chosen here, or the default one of the default AI.
func (now state) model() string {
	if now.Choice.Model != "" && now.answers().ID == now.Choice.AI {
		return now.Choice.Model
	}
	if now.answers().Def {
		return now.Default.Model
	}
	return ""
}

// choose keeps what the person chose on the page.
func (s *server) choose(w http.ResponseWriter, r *http.Request) {
	var in choice
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<12)).Decode(&in) != nil {
		http.Error(w, "A choice is needed.", http.StatusBadRequest)
		return
	}
	s.change(func(now *state) {
		now.Choice = in
		now.AI = now.answers().Name
	})
	data, _ := json.Marshal(in)
	_ = os.WriteFile(s.kept, data, 0o600)
	w.WriteHeader(http.StatusNoContent)
}

// connect asks the person in AnyOwl, for the first time or for more, and waits for their answer in the background.
func (s *server) connect(w http.ResponseWriter, _ *http.Request) {
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Minute)
	s.mu.Lock()
	if s.asking != nil {
		s.asking()
	}
	s.asking = cancel
	s.mu.Unlock()
	link, err := s.owl.Connect(ctx)
	s.change(func(now *state) {
		now.Refused, now.Problem, now.Check, now.Open = false, "", link.Check, ""
		if err != nil {
			now.Problem = err.Error()
		} else if !link.Opened {
			now.Open = link.Open
		}
	})
	w.WriteHeader(http.StatusNoContent)
	if err != nil {
		cancel()
		return
	}
	go func() {
		defer cancel()
		said := link
		for said.Status == "waiting" && err == nil {
			said, err = s.owl.Wait(ctx, link.ID)
		}
		if errors.Is(ctx.Err(), context.Canceled) {
			return // Asked again in the meantime.
		}
		s.change(func(now *state) {
			now.Check, now.Open = "", ""
			now.Refused = said.Status == "no" && !now.Linked
			if err != nil {
				now.Problem = "The request to connect has ended. Press Connect again."
			}
		})
		s.look(context.Background())
	}()
}

func (s *server) question(text, after string) owl.Question {
	s.mu.Lock()
	now, a := s.now, s.now.answers()
	s.mu.Unlock()
	q := owl.Question{Text: text, System: s.app.System, Remember: s.app.Remember, After: after, Web: s.app.Web && a.Web && !now.Choice.NoWeb}
	if now.Choose && !a.There {
		q.AI, q.Model = a.ID, now.model()
	}
	return q
}

// soon says that a question comes: the same one as in ask, but for the text.
func (s *server) soon(w http.ResponseWriter, r *http.Request) {
	var in struct{ After string }
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<10)).Decode(&in) == nil {
		s.owl.Soon(r.Context(), s.question("", in.After))
	}
	w.WriteHeader(http.StatusNoContent)
}

// ask passes a question on, and the answer back as it comes. When the page stops reading, the question is stopped.
func (s *server) ask(w http.ResponseWriter, r *http.Request) {
	var in struct{ Text, After string }
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 8<<20)).Decode(&in) != nil || strings.TrimSpace(in.Text) == "" {
		http.Error(w, "A question is needed.", http.StatusBadRequest)
		return
	}
	w.Header().Set("Content-Type", "application/x-ndjson")
	answer, err := s.owl.Ask(r.Context(), s.question(in.Text, in.After))
	if err != nil {
		_ = json.NewEncoder(w).Encode(map[string]string{"type": "error", "message": "AnyOwl is not running.", "fix": "Start it and ask again."})
		return
	}
	defer answer.Close()
	part := make([]byte, 32<<10)
	for {
		n, err := answer.Read(part)
		if _, wrong := w.Write(part[:n]); wrong != nil || err != nil {
			return
		}
		_ = http.NewResponseController(w).Flush()
	}
}

// A small chat site. The answers come from the AI that each user already has. Run it in this folder: go run main.go
//
// The page talks to this server with plain HTTP. The user's own computer also connects to this server, at /owl. There,
// AnyOwl opens a WebSocket, receives questions and sends back answers.
package main

import (
	"bufio"
	"cmp"
	"crypto/rand"
	"crypto/sha1"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"maps"
	"net"
	"net/http"
	"net/url"
	"os"
	"sync"
	"time"
)

// Change these for your own site.
const (
	name   = "Small talk"
	about  = "A small chat site"
	system = "You are a friendly partner in a chat. Answer briefly, in the language you are spoken to."
	pages  = "../page"
	links  = "links.json" // The connected computers. You can use a table in your database instead.
)

var port = cmp.Or(os.Getenv("PORT"), "7790")
var address = "http://127.0.0.1:" + port // On a public site: https://your.site

// me returns the user who is signed in. Put your own sign-in here. Until then, every user is the same person.
func me(*http.Request) string { return "you@example.com" }

type object = map[string]any

// A computer that is connected to this site. It stays in the list when its connection is lost.
type computer struct {
	Account string // The fields below are not saved.
	line    *line
	since   time.Time // when it connected or disconnected
	here    int       // 0 not connected, 1 connected, 2 ready to answer
	status  json.RawMessage
}

// A question that a user is waiting for.
type question struct {
	id, account string
	ask         object
	computer    *computer // the computer that got the question
	line        *line     // and the connection it was sent on
	events      []json.RawMessage
	seen        int // the n of the last event
	stop, over  bool
	news        chan bool
}

// All data of the server. Lock mu before you read or change it, and send nothing while it is locked.
var (
	mu        sync.Mutex
	codes     = map[string]string{}    // code => account
	refused   = map[string]bool{}      // the accounts that said no in AnyOwl
	computers = map[string]*computer{} // by the SHA-256 of the token, so that nobody can use a stolen file
	questions = map[string]*question{}
)

func main() {
	if data, err := os.ReadFile(links); err == nil && json.Unmarshal(data, &computers) != nil {
		log.Fatal(links, " cannot be read")
	}
	for _, c := range computers {
		c.since = time.Now()
	}
	http.Handle("GET /", http.FileServer(http.Dir(pages)))
	http.HandleFunc("GET /owl", door)
	http.HandleFunc("GET /api/me", showMe)
	http.HandleFunc("POST /api/link", newCode)
	http.HandleFunc("POST /api/soon", soon)
	http.HandleFunc("POST /api/ask", ask)
	http.HandleFunc("POST /api/stop", stop)
	log.Print("Open ", address)
	log.Fatal((&http.Server{Addr: "127.0.0.1:" + port, ReadHeaderTimeout: 10 * time.Second}).ListenAndServe())
}

// ---- For the page ----

func showMe(w http.ResponseWriter, r *http.Request) {
	mu.Lock()
	answer := object{"linked": false, "refused": refused[me(r)], "status": nil}
	if c := choose(me(r)); c != nil {
		answer = object{"linked": true, "status": c.status}
	}
	mu.Unlock()
	json.NewEncoder(w).Encode(answer)
}

func newCode(w http.ResponseWriter, r *http.Request) {
	if !read(w, r, &object{}) {
		return
	}
	code, site := rand.Text()[:10], address+"/owl"
	mu.Lock()
	codes[code] = me(r)
	delete(refused, me(r))
	mu.Unlock()
	time.AfterFunc(10*time.Minute, func() { useCode(code) })
	open := "anyowl://link?site=" + url.QueryEscape(site) + "&code=" + code
	json.NewEncoder(w).Encode(object{"code": code, "site": site, "open": open})
}

// The errors of the site itself. All other errors come from AnyOwl.
var problems = map[string]string{
	"computer_off": "Your computer is not connected. Start AnyOwl there and try again.",
	"not_linked":   "No computer is connected to this site any more. Connect one again.",
	"stopped":      "The question was stopped.",
}

// settings is what a question has besides its id and its text.
func settings(kind, after string) object {
	q := object{"type": kind, "system": system, "remember": true}
	if after != "" {
		q["after"] = after
	}
	return q
}

// soon tells the computer that the user began to write. The AI's program is then open when the question comes.
func soon(w http.ResponseWriter, r *http.Request) {
	var in struct{ After string }
	if !read(w, r, &in) {
		return
	}
	mu.Lock()
	var l *line
	if c := choose(me(r)); c != nil {
		l = c.line
	}
	mu.Unlock()
	if l != nil {
		l.say(settings("soon", in.After))
	}
	w.WriteHeader(http.StatusNoContent)
}

func ask(w http.ResponseWriter, r *http.Request) {
	var in struct{ ID, Text, After string }
	if !read(w, r, &in) {
		return
	}
	q := &question{id: in.ID, account: me(r), news: make(chan bool, 1)}
	q.ask = settings("ask", in.After)
	q.ask["id"], q.ask["text"] = in.ID, in.Text
	mu.Lock()
	if questions[q.id] != nil {
		mu.Unlock()
		http.Error(w, "This question is already being answered.", http.StatusConflict)
		return
	}
	questions[q.id] = q
	mu.Unlock()
	defer q.leave()

	out := json.NewEncoder(w) // one event per line
	w.Header().Set("Content-Type", "application/x-ndjson")
	look := time.NewTicker(200 * time.Millisecond)
	defer look.Stop()
	for {
		mu.Lock()
		events, over := q.events, q.over
		q.events = nil
		line, problem := q.place()
		mu.Unlock()
		for _, event := range events {
			out.Encode(event)
		}
		http.NewResponseController(w).Flush()
		if over {
			return
		} else if problem != "" {
			out.Encode(object{"type": "error", "id": q.id, "code": problem, "message": problems[problem]})
			return
		} else if line != nil {
			line.say(q.ask)
		}
		select {
		case <-q.news:
		case <-look.C:
		case <-r.Context().Done(): // The user closed the page.
			return
		}
	}
}

func stop(w http.ResponseWriter, r *http.Request) {
	var in struct{ ID string }
	if !read(w, r, &in) {
		return
	}
	mu.Lock()
	if q := questions[in.ID]; q != nil && q.account == me(r) {
		q.stop = true
	}
	mu.Unlock()
	w.WriteHeader(http.StatusNoContent)
}

// read reads what the page sent. It refuses requests that come from the pages of other websites.
func read(w http.ResponseWriter, r *http.Request, into any) bool {
	if from := r.Header.Get("Sec-Fetch-Site"); from != "" && from != "same-origin" {
		http.Error(w, "Requests from other sites are not allowed.", http.StatusForbidden)
		return false
	}
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 1<<20))
	if err != nil || len(body) > 0 && json.Unmarshal(body, into) != nil {
		http.Error(w, "The server could not read this request.", http.StatusBadRequest)
		return false
	}
	return true
}

// ---- Questions and computers ----

// choose finds the best computer of the account: one that is ready if possible, and the one that connected last.
func choose(account string) (best *computer) {
	for _, c := range computers {
		if c.Account == account && (best == nil || c.here > best.here || c.here == best.here && c.since.After(best.since)) {
			best = c
		}
	}
	return best
}

// place finds the connection for the question, the first time and again after a lost connection. It can also return the problem
// that ends the question.
func (q *question) place() (on *line, problem string) {
	best := choose(q.account)
	if q.stop {
		return nil, "stopped"
	} else if best == nil {
		return nil, "not_linked"
	}
	// Another computer may take over, but only if the first one has not started to answer.
	if q.computer == nil || q.computer.line == nil && best.line != nil && q.seen == 0 {
		if q.line != nil && q.computer != best {
			go q.computer.stop(q.id)
		}
		q.computer = best
	}
	if q.computer.line == nil {
		// Laptops sleep and servers are replaced, so a computer that was connected a moment ago gets time to come back.
		if time.Since(q.computer.since) > 75*time.Second {
			problem = "computer_off"
		}
	} else if q.line != q.computer.line {
		q.line, q.ask["seen"] = q.computer.line, q.seen
		on = q.line
	}
	return on, problem
}

// leave is called when nobody waits for the question any more. If the question still runs, it is stopped.
func (q *question) leave() {
	mu.Lock()
	defer mu.Unlock()
	delete(questions, q.id)
	if !q.over && q.line != nil {
		go q.computer.stop(q.id)
	}
}

// stop stops a question, now or as soon as the computer is back. After 20 minutes, the computer has deleted it anyway.
func (c *computer) stop(id string) {
	for range 20 * 60 {
		mu.Lock()
		l := c.line
		mu.Unlock()
		if l != nil && l.say(object{"type": "stop", "id": id}) == nil {
			return
		}
		time.Sleep(time.Second)
	}
}

// ---- The WebSocket for AnyOwl: one JSON object per message ----

func door(w http.ResponseWriter, r *http.Request) {
	l, err := upgrade(w, r)
	if err != nil {
		http.Error(w, "This address is for AnyOwl.", http.StatusBadRequest)
		return
	}
	defer l.conn.Close()
	silent := time.AfterFunc(10*time.Second, func() { l.conn.Close() })
	defer silent.Stop()
	var account string // the account that the code belongs to
	var c *computer    // the computer, after it has sent its token
	for {
		raw, err := l.hear()
		var m struct {
			Type, Code, Token, ID string
			N                     int
			Ready                 bool
		}
		if err != nil || json.Unmarshal(raw, &m) != nil {
			return
		}
		silent.Stop()
		switch {
		case c == nil && m.Type == "hello" && m.Code != "":
			if account = useCode(m.Code); account == "" {
				l.say(object{"type": "refused"})
				return
			}
			l.say(object{"type": "who", "app": name, "about": about, "account": account})
		case c == nil && m.Type == "no" && account != "":
			mu.Lock()
			refused[account] = true
			mu.Unlock()
			return
		case c == nil && m.Type == "agree" && account != "":
			token := rand.Text() + rand.Text()
			mu.Lock()
			computers[hash(token)] = &computer{Account: account, since: time.Now()}
			save()
			mu.Unlock()
			l.say(object{"type": "linked", "token": token})
		case c == nil && m.Type == "hello":
			mu.Lock()
			c = computers[hash(m.Token)]
			mu.Unlock()
			if c == nil {
				l.say(object{"type": "refused"})
				return
			}
			l.known = true
			l.say(object{"type": "welcome"})
			c.comes(l)
			defer c.goes(l)
		case c == nil: // AnyOwl never sends anything else first.
			return
		case m.Type == "status":
			mu.Lock()
			c.status, c.here = raw, 1
			if m.Ready {
				c.here = 2
			}
			mu.Unlock()
		case m.Type == "bye": // The person disconnected this site.
			mu.Lock()
			maps.DeleteFunc(computers, func(_ string, other *computer) bool { return other == c })
			save()
			mu.Unlock()
			return
		default:
			l.pass(m.ID, m.N, m.Type == "done" || m.Type == "error", raw)
		}
	}
}

func (c *computer) comes(l *line) {
	mu.Lock()
	defer mu.Unlock()
	c.line, c.here, c.since = l, 1, time.Now()
}

func (c *computer) goes(l *line) {
	mu.Lock()
	defer mu.Unlock()
	if c.line == l { // Otherwise it has already come back on another connection.
		c.line, c.here, c.since, c.status = nil, 0, time.Now(), nil
	}
}

// pass gives an event to the question that waits for it. After a lost connection, some events come twice, and for some nobody
// waits any more.
func (l *line) pass(id string, n int, last bool, event json.RawMessage) {
	mu.Lock()
	defer mu.Unlock()
	q := questions[id]
	if q == nil || q.line != l || q.over || n <= q.seen && !last {
		return
	}
	q.events, q.seen, q.over = append(q.events, event), n, last
	select {
	case q.news <- true:
	default: // It already has a signal waiting.
	}
}

// useCode returns the account of a code. A code works only once.
func useCode(code string) string {
	mu.Lock()
	defer mu.Unlock()
	defer delete(codes, code)
	return codes[code]
}

func hash(token string) string { return fmt.Sprintf("%x", sha256.Sum256([]byte(token))) }

func save() {
	data, _ := json.Marshal(computers)
	if err := os.WriteFile(links, data, 0o600); err != nil {
		log.Print(err)
	}
}

// ---- The parts of WebSocket that this site needs. A package can do this for you. ----

type line struct {
	conn    net.Conn
	from    *bufio.Reader
	known   bool // Unknown callers may send only short messages. Computers we know may send up to 32 MB.
	writing sync.Mutex
}

func upgrade(w http.ResponseWriter, r *http.Request) (*line, error) {
	key := r.Header.Get("Sec-WebSocket-Key")
	if key == "" {
		return nil, errors.New("not a WebSocket")
	}
	conn, buffer, err := http.NewResponseController(w).Hijack()
	if err != nil {
		return nil, err
	}
	sum := sha1.Sum([]byte(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"))
	fmt.Fprintf(conn, "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: %s\r\n\r\n",
		base64.StdEncoding.EncodeToString(sum[:]))
	return &line{conn: conn, from: buffer.Reader}, nil
}

// hear waits for the next complete message. It stops if nothing arrives for 70 seconds. AnyOwl sends a ping every 25 seconds.
func (l *line) hear() (message []byte, err error) {
	most := uint64(10_000)
	if l.known {
		most = 32 << 20
	}
	for {
		l.conn.SetReadDeadline(time.Now().Add(70 * time.Second))
		var head [2]byte
		if _, err := io.ReadFull(l.from, head[:]); err != nil {
			return nil, err
		}
		size := uint64(head[1] & 127)
		switch size {
		case 126:
			var long uint16
			err = binary.Read(l.from, binary.BigEndian, &long)
			size = uint64(long)
		case 127:
			err = binary.Read(l.from, binary.BigEndian, &size)
		}
		if err != nil || head[1] < 128 || size+uint64(len(message)) > most {
			return nil, errors.New("not a message for a server")
		}
		data := make([]byte, 4+size)
		if _, err := io.ReadFull(l.from, data); err != nil {
			return nil, err
		}
		mask, data := data[:4], data[4:]
		for i := range data {
			data[i] ^= mask[i%4]
		}
		switch head[0] & 15 {
		case 8:
			return nil, io.EOF
		case 9:
			l.write(10, data) // ping, pong
		case 0, 1, 2:
			message = append(message, data...)
			if head[0] >= 128 { // The last part of the message.
				return message, nil
			}
		}
	}
}

func (l *line) say(what object) error {
	data, err := json.Marshal(what)
	if err != nil {
		return err
	}
	return l.write(1, data)
}

func (l *line) write(kind byte, data []byte) error {
	frame := []byte{128 | kind}
	switch size := len(data); {
	case size < 126:
		frame = append(frame, byte(size))
	case size < 1<<16:
		frame = binary.BigEndian.AppendUint16(append(frame, 126), uint16(size))
	default:
		frame = binary.BigEndian.AppendUint64(append(frame, 127), uint64(size))
	}
	l.writing.Lock()
	defer l.writing.Unlock()
	l.conn.SetWriteDeadline(time.Now().Add(10 * time.Second))
	_, err := l.conn.Write(append(frame, data...))
	return err
}

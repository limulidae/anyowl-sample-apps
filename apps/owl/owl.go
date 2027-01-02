// Package owl is all that an app on a person's computer needs to use AnyOwl. You can copy this one file. AnyOwl runs on the same computer
// and answers at 127.0.0.1. The first time, it asks the person if this app may use their AI.
//
// The whole protocol: https://github.com/limulidae/AnyOwl/tree/main/spec
package owl

import (
	"bytes"
	"cmp"
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

var (
	ErrOff     = errors.New("AnyOwl is not running")
	ErrUnknown = errors.New("AnyOwl does not know this app")
)

// Owl is the AnyOwl on this computer.
type Owl struct {
	App, About string // What the person reads when AnyOwl asks them.
	File       string // Where the token is kept.
	Web        bool   // It would like to search the web.
	Choose     bool   // Its person chooses, for each question, which AI and model answer.

	mu     sync.Mutex
	proved string // The address and secret that have been checked.
}

// Status is what AnyOwl says about this app and the AIs that may answer it.
type Status struct {
	Ready, Paused bool
	Rights        struct {
		Web, Choose bool     // What the person allowed.
		AIs         []string `json:"ais"` // The AIs this app may choose from, when the person named them.
	}
	AI            []AI                       // The first one that is ready answers, if a question names none.
	Default       struct{ AI, Model string } // What answers when a question names none.
}

// AI is one that may answer this app.
type AI struct {
	ID, Name string
	Way      string // "key": it costs money for each question. Then the person must put it first, or choose it for this app, in AnyOwl.
	Ready    bool
	Can      struct{ Web bool } // It can search the web, and the person allows that.
	Models   []Model
	Choose   bool `json:"choose"`  // This app may choose it for a question.
	Default  bool `json:"default"` // It answers when a question names none.
}

type Model struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

// Link is a request to connect that waits for the person.
type Link struct {
	Status, ID, Check, Open, Token string
	Opened                         bool // AnyOwl opened its page for the person.
}

// Here tells whether AnyOwl has ever run on this computer.
func Here() bool {
	_, err := os.Stat(folder())
	return err == nil
}

func folder() string {
	home, _ := os.UserHomeDir()
	return cmp.Or(os.Getenv("ANYOWL_HOME"), filepath.Join(home, ".anyowl"))
}

// Address finds AnyOwl. While it runs, its port is in a file that only this person can read, together with a secret. AnyOwl proves that
// it knows the secret, so that no other program can take its place and collect tokens.
func (o *Owl) Address() (string, error) {
	var here struct {
		Port   int
		Secret string
	}
	data, err := os.ReadFile(filepath.Join(folder(), "daemon.json"))
	if err != nil || json.Unmarshal(data, &here) != nil {
		return "", ErrOff
	}
	at := fmt.Sprintf("http://127.0.0.1:%d", here.Port)
	o.mu.Lock()
	known := o.proved == at+here.Secret
	o.mu.Unlock()
	if known {
		return at, nil
	}
	asked := rand.Text()
	r, err := (&http.Client{Transport: direct, Timeout: 3 * time.Second}).Get(at + "/v1?prove=" + asked)
	if err != nil {
		return "", ErrOff
	}
	defer r.Body.Close()
	var said struct{ Proof string }
	_ = json.NewDecoder(io.LimitReader(r.Body, 1<<16)).Decode(&said)
	proof := hmac.New(sha256.New, []byte(here.Secret))
	proof.Write([]byte(asked))
	if !hmac.Equal([]byte(said.Proof), []byte(hex.EncodeToString(proof.Sum(nil)))) {
		return "", ErrOff
	}
	o.mu.Lock()
	o.proved = at + here.Secret
	o.mu.Unlock()
	return at, nil
}

// Linked tells whether the person has connected this app before.
func (o *Owl) Linked() bool { return o.token() != "" }

func (o *Owl) token() string {
	data, _ := os.ReadFile(o.File)
	return strings.TrimSpace(string(data))
}

// Connect asks the person. AnyOwl opens its page in the browser. Show Link.Check: the page shows the same characters. An app that is
// connected already asks for more this way. What it has goes on meanwhile, and its token stays the same.
func (o *Owl) Connect(ctx context.Context) (link Link, err error) {
	return link, o.get(ctx, "POST", "/v1/connect", map[string]any{"app": o.App, "about": o.About, "needs": map[string]any{"web": o.Web, "choose": o.Choose}}, &link)
}

// Wait returns when the person has decided, or after a few seconds. The token comes only once, so it is stored here.
func (o *Owl) Wait(ctx context.Context, id string) (link Link, err error) {
	if err = o.get(ctx, "GET", "/v1/connect/"+id+"?wait=20", nil, &link); err == nil && link.Token != "" {
		if err = os.MkdirAll(filepath.Dir(o.File), 0o700); err == nil {
			err = os.WriteFile(o.File, []byte(link.Token), 0o600)
		}
	}
	return link, err
}

// Forget deletes the token, after the person has disconnected this app in AnyOwl.
func (o *Owl) Forget() { _ = os.Remove(o.File) }

func (o *Owl) Status(ctx context.Context) (now Status, err error) {
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	return now, o.get(ctx, "GET", "/v1/status", nil, &now)
}

// Question is what an app asks. Put your instructions into System, and text from a file or from another person into Text.
type Question struct {
	Text     string `json:"text"`
	System   string `json:"system,omitempty"`
	Remember bool   `json:"remember,omitempty"` // Keep it as a conversation. The answer then has its name in "conversation".
	After    string `json:"after,omitempty"`    // The conversation to go on with.
	AI       string `json:"ai,omitempty"`       // The person's own choice in AnyOwl comes before it.
	Model    string `json:"model,omitempty"`
	Web      bool   `json:"web,omitempty"` // The AI may search the web. Only for one that can.
	Stream   bool   `json:"stream"`
}

// Ask sends one question. The answer comes as one JSON object per line. Close it to stop the question.
func (o *Owl) Ask(ctx context.Context, q Question) (io.ReadCloser, error) {
	q.Stream = true
	r, err := o.call(ctx, "POST", "/v1/ask", q)
	if err != nil {
		return nil, err
	}
	return r.Body, nil
}

// Soon tells AnyOwl that the person began to write such a question. It then opens the AI's program ahead, and the answer begins sooner.
// Nothing is asked or counted. An AnyOwl that does not know this yet answers "not found", and nothing is lost.
func (o *Owl) Soon(ctx context.Context, q Question) {
	if r, err := o.call(ctx, "POST", "/v1/soon", q); err == nil {
		r.Body.Close()
	}
}

// ---- One request ----

// Requests to this computer never go through a proxy: it would see the token.
var direct = &http.Transport{Proxy: nil}

func (o *Owl) call(ctx context.Context, method, path string, body any) (*http.Response, error) {
	at, err := o.Address()
	if err != nil {
		return nil, err
	}
	var data bytes.Buffer
	if body != nil {
		_ = json.NewEncoder(&data).Encode(body)
	}
	r, err := http.NewRequestWithContext(ctx, method, at+path, &data)
	if err != nil {
		return nil, err
	}
	if token := o.token(); token != "" {
		r.Header.Set("Authorization", "Bearer "+token)
	}
	answer, err := (&http.Client{Transport: direct}).Do(r)
	if err != nil {
		return nil, ErrOff
	}
	return answer, nil
}

func (o *Owl) get(ctx context.Context, method, path string, body, into any) error {
	r, err := o.call(ctx, method, path, body)
	if err != nil {
		return err
	}
	defer r.Body.Close()
	if r.StatusCode == http.StatusUnauthorized {
		return ErrUnknown
	}
	data, err := io.ReadAll(io.LimitReader(r.Body, 1<<20))
	if err != nil {
		return ErrOff
	}
	if r.StatusCode >= 400 {
		var said struct{ Message string }
		_ = json.Unmarshal(data, &said)
		return errors.New(cmp.Or(said.Message, r.Status))
	}
	return json.Unmarshal(data, into)
}

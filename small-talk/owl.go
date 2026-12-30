package main

// This file is all that a program needs to use AnyOwl. AnyOwl runs on the person's computer and answers at 127.0.0.1. The first time, it
// asks the person if this program may use their AI. The whole protocol: https://github.com/limulidae/AnyOwl/tree/main/spec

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

// Change these for your own program.
const (
	app    = "Small talk"
	about  = "A small chat, to show how a program uses AnyOwl"
	system = "You are a friendly partner in a small chat. Answer briefly, in the language you are spoken to. Write plain text without Markdown."
)

var (
	errOff     = errors.New("AnyOwl is not running")
	errUnknown = errors.New("AnyOwl does not know this program")
)

// Owl is the AnyOwl on this computer. File is where the token is kept.
type Owl struct {
	File string

	mu     sync.Mutex
	proved string // The address and secret that have been checked.
}

// Status is what AnyOwl says about this program and the AIs that may answer it.
type Status struct {
	Ready, Paused bool
	AI            []struct {
		Name  string
		Ready bool
	}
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
		return "", errOff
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
		return "", errOff
	}
	defer r.Body.Close()
	var said struct{ Proof string }
	_ = json.NewDecoder(io.LimitReader(r.Body, 1<<16)).Decode(&said)
	proof := hmac.New(sha256.New, []byte(here.Secret))
	proof.Write([]byte(asked))
	if !hmac.Equal([]byte(said.Proof), []byte(hex.EncodeToString(proof.Sum(nil)))) {
		return "", errOff
	}
	o.mu.Lock()
	o.proved = at + here.Secret
	o.mu.Unlock()
	return at, nil
}

// Linked tells whether the person has connected this program before.
func (o *Owl) Linked() bool { return o.token() != "" }

func (o *Owl) token() string {
	data, _ := os.ReadFile(o.File)
	return strings.TrimSpace(string(data))
}

// Connect asks the person. AnyOwl opens its page in the browser. Show Link.Check: the page shows the same characters.
func (o *Owl) Connect(ctx context.Context) (link Link, err error) {
	return link, o.get(ctx, "POST", "/v1/connect", map[string]any{"app": app, "about": about}, &link)
}

// Wait returns when the person has decided, or after a few seconds. The token comes only once, so it is stored here.
func (o *Owl) Wait(ctx context.Context, id string) (link Link, err error) {
	if err = o.get(ctx, "GET", "/v1/connect/"+id+"?wait=20", nil, &link); err == nil && link.Status == "yes" {
		if err = os.MkdirAll(filepath.Dir(o.File), 0o700); err == nil {
			err = os.WriteFile(o.File, []byte(link.Token), 0o600)
		}
	}
	return link, err
}

// Forget deletes the token, after the person has disconnected this program in AnyOwl.
func (o *Owl) Forget() { _ = os.Remove(o.File) }

func (o *Owl) Status(ctx context.Context) (now Status, err error) {
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	return now, o.get(ctx, "GET", "/v1/status", nil, &now)
}

// Ask sends one question. The answer comes as one JSON object per line. Close it to stop the question.
func (o *Owl) Ask(ctx context.Context, text, after string) (io.ReadCloser, error) {
	question := map[string]any{"text": text, "system": system, "stream": true, "remember": true}
	if after != "" {
		question["after"] = after // The conversation goes on.
	}
	r, err := o.call(ctx, "POST", "/v1/ask", question)
	if err != nil {
		return nil, err
	}
	return r.Body, nil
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
		return nil, errOff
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
		return errUnknown
	}
	data, err := io.ReadAll(io.LimitReader(r.Body, 1<<20))
	if err != nil {
		return errOff
	}
	if r.StatusCode >= 400 {
		var said struct{ Message string }
		_ = json.Unmarshal(data, &said)
		return errors.New(cmp.Or(said.Message, r.Status))
	}
	return json.Unmarshal(data, into)
}

// Package appwindow is the GetSetMix window on the computer
// (docs/design/app-window.md). It asks where to download (on the paired
// server or on this computer) and then shows that page in the same window.
// The local app, the engine, starts hidden at once, while the DJ chooses, and
// stops when the server is chosen or the window closes.
package appwindow

import (
	_ "embed"
	"encoding/json"
	"path/filepath"
	"strings"
	"sync"
)

// Options is what the window needs to know.
type Options struct {
	Engine   string             // the local app's program
	AppData  string             // the local app's data folder (settings, log)
	Server   string             // the paired server's address; "" for none
	Language string             // "it" or "en"
	DataDir  string             // where the web view keeps its data (logins, storage)
	Open     func(string) error // shows a file in its default program
	Logf     func(format string, v ...any)
}

// Run shows the window until it is closed. It returns an error only when no
// window could be opened.
func Run(o Options) error {
	if !firstWindow() {
		return nil // the open one was brought to the front
	}
	v, err := newView(o.DataDir)
	if err != nil {
		return err
	}
	defer v.Destroy()
	run(v, o, func() engine { return startEngine(o.Engine, o.AppData, o.Logf) })
	return nil
}

// view is what run needs of a window: the system's web view, or a fake in a test.
type view interface {
	Bind(name string, f any) error
	SetHtml(html string)
	Navigate(url string)
	Eval(js string)
	Dispatch(f func())
	Run()
	Destroy()
}

//go:embed choice.html
var choiceHTML string

// The page's states. Only "choosing" and "failed" take a call from the page:
// once another page is shown, a call from it does nothing.
const (
	choosing = "choosing"
	starting = "starting"
	failed   = "failed"
	shown    = "shown"
)

// run drives the window: the choice, the engine, the page shown.
func run(v view, o Options, start func() engine) {
	var mu sync.Mutex
	eng := start()
	state := choosing
	if o.Server == "" {
		state = starting // nothing to choose
	}
	page := choicePage(o, state) // before the page can call and change state

	// open shows the local page once the engine answers, or the error.
	open := func(e engine) {
		url, err := e.Wait()
		v.Dispatch(func() {
			mu.Lock()
			defer mu.Unlock()
			if state != starting || e != eng {
				return // the window moved on meanwhile
			}
			if err != nil {
				o.Logf("app: the local app did not start: %v", err)
				state = failed
				v.Eval("show('failed')")
				return
			}
			state = shown
			v.Navigate(url)
		})
	}

	_ = v.Bind("gsm", func(action string) {
		mu.Lock()
		defer mu.Unlock()
		switch {
		case state == choosing && action == "server":
			state = shown
			go eng.Stop()
			v.Navigate(o.Server)
		case state == choosing && action == "here":
			state = starting
			v.Eval("show('starting')")
			go open(eng)
		case state == failed && action == "retry":
			eng.Stop()
			eng = start()
			state = starting
			v.Eval("show('starting')")
			go open(eng)
		case state == failed && action == "log":
			if err := o.Open(filepath.Join(o.AppData, "getsetmix.log")); err != nil {
				o.Logf("app: opening the log: %v", err)
			}
		}
	})
	v.SetHtml(page)
	if o.Server == "" {
		go open(eng)
	}
	v.Run()

	mu.Lock()
	e := eng
	mu.Unlock()
	e.Stop()
}

// choicePage is the page with what it needs filled in.
func choicePage(o Options, state string) string {
	lang := "en"
	if o.Language == "it" {
		lang = "it"
	}
	data, _ := json.Marshal(map[string]string{"lang": lang, "server": o.Server, "state": state})
	return strings.Replace(choiceHTML, "/*SETTINGS*/{}", string(data), 1)
}

package appwindow

import (
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

// fakeView records what run asks of the window; Run lasts until close.
type fakeView struct {
	mu        sync.Mutex
	html      string
	navigated []string
	evals     []string
	gsm       func(string)
	closed    chan struct{}
}

func (f *fakeView) Bind(_ string, fn any) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.gsm = fn.(func(string))
	return nil
}
func (f *fakeView) SetHtml(h string) { f.mu.Lock(); f.html = h; f.mu.Unlock() }
func (f *fakeView) Navigate(url string) {
	f.mu.Lock()
	f.navigated = append(f.navigated, url)
	f.mu.Unlock()
}
func (f *fakeView) Eval(js string)     { f.mu.Lock(); f.evals = append(f.evals, js); f.mu.Unlock() }
func (f *fakeView) Dispatch(fn func()) { fn() }
func (f *fakeView) Run()               { <-f.closed }
func (f *fakeView) Destroy()           {}

// call is the page calling window.gsm(action).
func (f *fakeView) call(action string) {
	f.mu.Lock()
	fn := f.gsm
	f.mu.Unlock()
	fn(action)
}

func (f *fakeView) seen() (html string, navigated, evals []string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.html, slices.Clone(f.navigated), slices.Clone(f.evals)
}

type fakeEngine struct {
	url     string
	err     error
	ready   chan struct{}
	stopped atomic.Int32
}

func (e *fakeEngine) Wait() (string, error) { <-e.ready; return e.url, e.err }
func (e *fakeEngine) Stop()                 { e.stopped.Add(1) }

// window runs run with a fake view and the given engines, one per start, and
// returns once the page is up.
func window(t *testing.T, o Options, engines ...*fakeEngine) (*fakeView, *atomic.Int32, chan struct{}) {
	t.Helper()
	v := &fakeView{closed: make(chan struct{})}
	var started atomic.Int32
	start := func() engine {
		n := started.Add(1)
		return engines[n-1]
	}
	if o.Logf == nil {
		o.Logf = t.Logf
	}
	done := make(chan struct{})
	go func() { run(v, o, start); close(done) }()
	eventually(t, func() bool { html, _, _ := v.seen(); return html != "" })
	return v, &started, done
}

func eventually(t *testing.T, ok func() bool) {
	t.Helper()
	for deadline := time.Now().Add(5 * time.Second); !ok(); time.Sleep(5 * time.Millisecond) {
		if time.Now().After(deadline) {
			t.Fatal("never happened")
		}
	}
}

func newEngine(url string, err error) *fakeEngine {
	return &fakeEngine{url: url, err: err, ready: make(chan struct{})}
}

// "On the server" opens the server in the same window and stops the local
// app; the server's page can then call nothing.
func TestTheServerChoiceOpensTheServerAndStopsTheLocalApp(t *testing.T) {
	eng := newEngine("http://127.0.0.1:8765", nil)
	v, _, done := window(t, Options{Server: "https://gsm.example"}, eng)
	if html, _, _ := v.seen(); !strings.Contains(html, `"state":"choosing"`) {
		t.Fatalf("the choice is not shown: %.200s", html)
	}
	v.call("server")
	eventually(t, func() bool { return eng.stopped.Load() > 0 })
	v.call("here") // from the server's page: ignored
	v.call("retry")
	close(eng.ready)
	close(v.closed)
	<-done
	if _, nav, evals := v.seen(); !slices.Equal(nav, []string{"https://gsm.example"}) || len(evals) != 0 {
		t.Fatalf("navigated %v, evals %v", nav, evals)
	}
}

// "On this computer" waits for the local app, then shows it; closing the
// window stops it.
func TestThisComputerOpensTheLocalAppWhenItAnswers(t *testing.T) {
	eng := newEngine("http://127.0.0.1:8765", nil)
	v, _, done := window(t, Options{Server: "https://gsm.example"}, eng)
	v.call("here")
	eventually(t, func() bool { _, _, e := v.seen(); return slices.Contains(e, "show('starting')") })
	close(eng.ready)
	eventually(t, func() bool { _, nav, _ := v.seen(); return len(nav) == 1 })
	v.call("server") // from the local page: ignored
	close(v.closed)
	<-done
	if _, nav, _ := v.seen(); !slices.Equal(nav, []string{"http://127.0.0.1:8765"}) {
		t.Fatalf("navigated %v", nav)
	}
	if eng.stopped.Load() == 0 {
		t.Fatal("closing the window left the local app running")
	}
}

// With no server paired there is nothing to choose.
func TestWithoutAServerTheLocalAppOpensDirectly(t *testing.T) {
	eng := newEngine("http://127.0.0.1:8765", nil)
	close(eng.ready)
	v, _, done := window(t, Options{}, eng)
	eventually(t, func() bool { _, nav, _ := v.seen(); return len(nav) == 1 })
	if html, _, _ := v.seen(); !strings.Contains(html, `"state":"starting"`) {
		t.Fatalf("the page did not start in the waiting state: %.200s", html)
	}
	close(v.closed)
	<-done
}

// A local app that does not start shows the error, the log on request, and
// starts again on "Try again".
func TestAFailedLocalAppCanBeTriedAgain(t *testing.T) {
	first, second := newEngine("", errTest), newEngine("http://127.0.0.1:9000", nil)
	close(first.ready)
	var opened []string
	o := Options{AppData: "data", Open: func(p string) error { opened = append(opened, p); return nil }}
	v, started, done := window(t, o, first, second)
	eventually(t, func() bool { _, _, e := v.seen(); return slices.Contains(e, "show('failed')") })
	v.call("log")
	v.call("retry")
	close(second.ready)
	eventually(t, func() bool { _, nav, _ := v.seen(); return len(nav) == 1 })
	close(v.closed)
	<-done
	if !slices.Equal(opened, []string{filepath.Join("data", "getsetmix.log")}) || started.Load() != 2 || first.stopped.Load() == 0 {
		t.Fatalf("log %v, started %d, first stopped %d", opened, started.Load(), first.stopped.Load())
	}
	if _, nav, _ := v.seen(); nav[0] != "http://127.0.0.1:9000" {
		t.Fatalf("navigated %v", nav)
	}
}

// The server's address goes into a script: it can't end it.
func TestTheChoicePageEscapesTheServerAddress(t *testing.T) {
	page := choicePage(Options{Server: `https://x/</script><script>alert(1)//`, Language: "it"}, choosing)
	if strings.Count(page, "</script>") != 1 || !strings.Contains(page, `"lang":"it"`) {
		t.Fatalf("%s", page[strings.Index(page, "const S"):][:200])
	}
}

var errTest = errorString("it stopped")

type errorString string

func (e errorString) Error() string { return string(e) }

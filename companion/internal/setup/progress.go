package setup

import (
	"context"
	"fmt"
	"io/fs"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"sync"
	"time"
)

// Progress is the launcher's window: the download running before Rekordbox
// starts, and a button to start Rekordbox now. Nothing shows until Show.
type Progress struct {
	mu       sync.Mutex
	waiting  bool // another fetch holds the lock
	done     int
	total    int
	lastSeen time.Time
	stop     chan struct{}
	once     sync.Once
}

// NewProgress makes a window not shown yet.
func NewProgress() *Progress { return &Progress{stop: make(chan struct{})} }

// Set records how many tracks of total are done.
func (p *Progress) Set(done, total int) {
	p.mu.Lock()
	p.waiting, p.done, p.total = false, done, total
	p.mu.Unlock()
}

// Wait records that another fetch is running and this one waits for it.
func (p *Progress) Wait() {
	p.mu.Lock()
	p.waiting = true
	p.mu.Unlock()
}

// Stopped is closed when the DJ wants Rekordbox now: the button, or the
// window closed.
func (p *Progress) Stopped() <-chan struct{} { return p.stop }

func (p *Progress) quit() { p.once.Do(func() { close(p.stop) }) }

// handler serves the window's page behind key.
func (p *Progress) handler(key string) http.Handler {
	static, _ := fs.Sub(uiFiles, "ui")
	mux := http.NewServeMux()
	mux.Handle("/", http.FileServer(http.FS(static)))
	mux.HandleFunc("GET /api/progress", func(rw http.ResponseWriter, r *http.Request) {
		p.mu.Lock()
		defer p.mu.Unlock()
		p.lastSeen = time.Now()
		writeJSON(rw, map[string]any{"waiting": p.waiting, "done": p.done, "total": p.total})
	})
	mux.HandleFunc("POST /api/start", func(rw http.ResponseWriter, r *http.Request) {
		p.quit()
		writeJSON(rw, map[string]bool{"ok": true})
	})
	return guard(key, "gsm_launch", "This window belongs to an earlier start of Rekordbox.", mux)
}

// Show opens the window until ctx ends.
func (p *Progress) Show(ctx context.Context) error {
	key := randomKey(18)
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return err
	}
	srv := &http.Server{Handler: p.handler(key), ReadHeaderTimeout: 10 * time.Second}
	go srv.Serve(ln)
	url := fmt.Sprintf("http://%s/progress.html?k=%s", ln.Addr(), key)
	closed, err := appWindow(ctx, url, filepath.Join(os.TempDir(), "getsetmix-launch-window"), 520, 260)
	if err != nil {
		srv.Close()
		return err
	}
	go func() {
		defer srv.Close()
		tick := time.NewTicker(2 * time.Second)
		defer tick.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-closed:
				p.quit()
				return
			case <-tick.C:
				// Without an app window, a tab that stopped asking is closed.
				p.mu.Lock()
				gone := closed == nil && !p.lastSeen.IsZero() && time.Since(p.lastSeen) > 10*time.Second
				p.mu.Unlock()
				if gone {
					p.quit()
					return
				}
			}
		}
	}()
	return nil
}

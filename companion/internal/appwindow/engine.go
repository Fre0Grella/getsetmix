package appwindow

import (
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"sync"
	"time"
)

// engine is the local app as the window sees it.
type engine interface {
	// Wait returns the address of the local page once it answers, or why it
	// never will.
	Wait() (string, error)
	// Stop ends it, if this window started it; later calls do nothing.
	Stop()
}

// Variables so tests can shorten them or move the port.
var (
	appPort      = 8765 // the local app's default port: what an open one uses
	startTimeout = 30 * time.Second
	stopTimeout  = 10 * time.Second
)

// process is the engine as a program this window started, or one already
// running that it found and leaves alone.
type process struct {
	url    string
	cmd    *exec.Cmd // nil: found running
	stdin  io.Closer
	exited chan struct{}
	err    error // why it could not start, or how it exited; read after exited
	once   sync.Once
}

// startEngine starts the local app on its usual port with its data in
// dataDir, or uses the one that already answers there. It never waits: Wait does.
func startEngine(exe, dataDir string, logf func(string, ...any)) engine {
	port := appPort
	if !free(port) {
		if answers(appURL(port)) {
			return &process{url: appURL(port)}
		}
		port = freePort() // something else has it
	}
	p := &process{url: appURL(port), exited: make(chan struct{})}
	// The app stops when this pipe closes: on Stop, or when the companion dies.
	p.cmd = exec.Command(exe, "--no-browser", "--port", strconv.Itoa(port), "--stop-with-parent")
	p.cmd.Env = append(os.Environ(), "GSM_DATA_DIR="+dataDir)
	stdin, err := p.cmd.StdinPipe()
	if err == nil {
		err = p.cmd.Start()
	}
	if err != nil {
		p.err = err
		close(p.exited)
		return p
	}
	p.stdin = stdin
	go func() {
		err := p.cmd.Wait()
		if err == nil {
			err = errors.New("it stopped")
		}
		p.err = err
		logf("app: the local app ended: %v", err)
		close(p.exited)
	}()
	return p
}

func (p *process) Wait() (string, error) {
	if p.cmd == nil && p.err == nil {
		return p.url, nil
	}
	deadline := time.After(startTimeout)
	for {
		select {
		case <-p.exited:
			return "", p.err
		case <-deadline:
			return "", fmt.Errorf("no answer in %s", startTimeout)
		case <-time.After(100 * time.Millisecond):
			if answers(p.url) {
				return p.url, nil
			}
		}
	}
}

func (p *process) Stop() {
	if p.cmd == nil || p.stdin == nil {
		return
	}
	p.once.Do(func() {
		_ = p.stdin.Close()
		select {
		case <-p.exited:
		case <-time.After(stopTimeout):
			_ = p.cmd.Process.Kill()
		}
	})
}

func appURL(port int) string { return "http://127.0.0.1:" + strconv.Itoa(port) }

// answers reports whether GetSetMix answers at url.
func answers(url string) bool {
	// Windows takes 2 s to refuse a local port: a short try first.
	conn, err := net.DialTimeout("tcp", strings.TrimPrefix(url, "http://"), 200*time.Millisecond)
	if err != nil {
		return false
	}
	conn.Close()
	c := http.Client{Timeout: time.Second}
	resp, err := c.Get(url + "/healthz")
	if err != nil {
		return false
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 16))
	return resp.StatusCode == http.StatusOK && strings.TrimSpace(string(body)) == "ok"
}

func free(port int) bool {
	l, err := net.Listen("tcp", "127.0.0.1:"+strconv.Itoa(port))
	if err != nil {
		return false
	}
	return l.Close() == nil
}

func freePort() int {
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return appPort
	}
	defer l.Close()
	return l.Addr().(*net.TCPAddr).Port
}

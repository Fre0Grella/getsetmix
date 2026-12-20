package appwindow

import (
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"strconv"
	"testing"
	"time"
)

// TestMain doubles as the local app when GSM_FAKE_APP is set: "serve"
// answers /healthz on --port until its stdin closes, "die" exits at once.
func TestMain(m *testing.M) {
	switch os.Getenv("GSM_FAKE_APP") {
	case "serve":
		port := os.Args[len(os.Args)-2] // ... --port N --stop-with-parent
		l, err := net.Listen("tcp", "127.0.0.1:"+port)
		if err != nil {
			os.Exit(2)
		}
		go http.Serve(l, http.HandlerFunc(func(rw http.ResponseWriter, _ *http.Request) { fmt.Fprint(rw, "ok") }))
		_, _ = io.Copy(io.Discard, os.Stdin)
		os.Exit(0)
	case "die":
		os.Exit(3)
	}
	os.Exit(m.Run())
}

// onPort moves the app's usual port to a free one for the test.
func onPort(t *testing.T) int {
	t.Helper()
	was := appPort
	appPort = freePort()
	t.Cleanup(func() { appPort = was })
	return appPort
}

func logf(t *testing.T) func(string, ...any) { return t.Logf }

// The engine answers on its usual port and stops when the window closes its pipe.
func TestTheLocalAppStartsAndStopsWithItsPipe(t *testing.T) {
	port := onPort(t)
	t.Setenv("GSM_FAKE_APP", "serve")
	e := startEngine(os.Args[0], t.TempDir(), logf(t))
	url, err := e.Wait()
	if err != nil || url != appURL(port) {
		t.Fatalf("%q, %v", url, err)
	}
	start := time.Now()
	e.Stop()
	if time.Since(start) > stopTimeout/2 || answers(url) {
		t.Fatal("the local app did not stop when its pipe closed")
	}
}

// A GetSetMix already answering on the port is used, and left running.
func TestALocalAppAlreadyRunningIsUsedAndLeftAlone(t *testing.T) {
	port := onPort(t)
	l, err := net.Listen("tcp", "127.0.0.1:"+strconv.Itoa(port))
	if err != nil {
		t.Fatal(err)
	}
	go http.Serve(l, http.HandlerFunc(func(rw http.ResponseWriter, _ *http.Request) { fmt.Fprint(rw, "ok") }))
	t.Cleanup(func() { l.Close() })
	t.Setenv("GSM_FAKE_APP", "die") // would fail if it were started
	e := startEngine(os.Args[0], t.TempDir(), logf(t))
	if url, err := e.Wait(); err != nil || url != appURL(port) {
		t.Fatalf("%q, %v", url, err)
	}
	e.Stop()
	if !answers(appURL(port)) {
		t.Fatal("a local app this window did not start was stopped")
	}
}

// Something else on the port: the local app gets another one.
func TestAnotherProgramOnThePortMovesTheLocalApp(t *testing.T) {
	port := onPort(t)
	l, err := net.Listen("tcp", "127.0.0.1:"+strconv.Itoa(port))
	if err != nil {
		t.Fatal(err)
	}
	go http.Serve(l, http.NotFoundHandler())
	t.Cleanup(func() { l.Close() })
	t.Setenv("GSM_FAKE_APP", "serve")
	e := startEngine(os.Args[0], t.TempDir(), logf(t))
	defer e.Stop()
	if url, err := e.Wait(); err != nil || url == appURL(port) {
		t.Fatalf("%q, %v", url, err)
	}
}

// A local app that ends at once is an error, without waiting out the timeout.
func TestALocalAppThatEndsIsAnError(t *testing.T) {
	onPort(t)
	t.Setenv("GSM_FAKE_APP", "die")
	start := time.Now()
	_, err := startEngine(os.Args[0], t.TempDir(), logf(t)).Wait()
	if err == nil || time.Since(start) > startTimeout/2 {
		t.Fatalf("%v after %s", err, time.Since(start))
	}
	if _, err := startEngine("no-such-program-gsm", t.TempDir(), logf(t)).Wait(); err == nil || errors.Is(err, nil) {
		t.Fatal("a missing program was not an error")
	}
}

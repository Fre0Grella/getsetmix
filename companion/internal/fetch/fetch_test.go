package fetch

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/Fre0Grella/getsetmix/companion/internal/config"
	"github.com/Fre0Grella/getsetmix/companion/internal/ledger"
	"github.com/Fre0Grella/getsetmix/companion/internal/ledger/ledgertest"
	"github.com/Fre0Grella/getsetmix/companion/internal/track"
)

type fakeServer struct {
	files  map[string]string
	served []string
}

func (s *fakeServer) handler(t *testing.T) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("/api/link/files", func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer tok" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		var l track.Listing
		for _, p := range []string{"A - One.mp3", "House/B - Two.mp3", "C - Three.mp3"} {
			if body, ok := s.files[p]; ok {
				l.Files = append(l.Files, track.File{Path: p, Size: int64(len(body)), MTime: 1_700_000_000})
			}
		}
		json.NewEncoder(w).Encode(l)
	})
	mux.HandleFunc("/api/link/file", func(w http.ResponseWriter, r *http.Request) {
		p := r.URL.Query().Get("path")
		s.served = append(s.served, p)
		w.Write([]byte(s.files[p]))
	})
	return mux
}

func TestRunDownloadsOnceAndRespectsDeletes(t *testing.T) {
	fs := &fakeServer{files: map[string]string{
		"A - One.mp3": "one", "House/B - Two.mp3": "two!", "C - Three.mp3": "three",
	}}
	srv := httptest.NewServer(fs.handler(t))
	defer srv.Close()
	dir := t.TempDir()
	// already here with the right size: adopted, not downloaded
	os.WriteFile(filepath.Join(dir, "C - Three.mp3"), []byte("three"), 0o644)

	c := &Client{Server: config.Server{URL: srv.URL + "/", Token: "tok", Folder: dir}}
	state := ledger.NewFetched()
	rep, err := c.Run(context.Background(), state, time.Now)
	if err != nil {
		t.Fatal(err)
	}
	if len(rep.Downloaded) != 2 || len(rep.Failed) != 0 || rep.Offered != 3 {
		t.Fatalf("report %+v", rep)
	}
	got, _ := os.ReadFile(filepath.Join(dir, "House", "B - Two.mp3"))
	if string(got) != "two!" {
		t.Fatalf("content %q", got)
	}
	if info, _ := os.Stat(filepath.Join(dir, "A - One.mp3")); info.ModTime().Unix() != 1_700_000_000 {
		t.Fatalf("mtime not kept: %v", info.ModTime())
	}
	if matches, _ := filepath.Glob(filepath.Join(dir, "*.part")); len(matches) != 0 {
		t.Fatalf("leftover parts %v", matches)
	}

	// The DJ deletes a track: the next run must not bring it back.
	os.Remove(filepath.Join(dir, "A - One.mp3"))
	fs.served = nil
	rep, err = c.Run(context.Background(), state, time.Now)
	if err != nil || len(rep.Downloaded) != 0 || len(fs.served) != 0 {
		t.Fatalf("second run: %+v %v served=%v", rep, err, fs.served)
	}
}

func TestShortDownloadIsRetried(t *testing.T) {
	mux := http.NewServeMux()
	mux.HandleFunc("/api/link/files", func(w http.ResponseWriter, r *http.Request) {
		json.NewEncoder(w).Encode(track.Listing{Files: []track.File{{Path: "x.mp3", Size: 10}}})
	})
	mux.HandleFunc("/api/link/file", func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte("short"))
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()
	dir := t.TempDir()
	c := &Client{Server: config.Server{URL: srv.URL, Token: "tok", Folder: dir}}
	state := ledger.NewFetched()
	rep, err := c.Run(context.Background(), state, time.Now)
	if err != nil || len(rep.Failed) != 1 || len(state.Legacy) != 0 {
		t.Fatalf("%+v %v", rep, err)
	}
	if entries, _ := os.ReadDir(dir); len(entries) != 0 {
		t.Fatalf("partial file left behind: %v", entries)
	}
}

func TestUnauthorized(t *testing.T) {
	srv := httptest.NewServer((&fakeServer{}).handler(t))
	defer srv.Close()
	c := &Client{Server: config.Server{URL: srv.URL, Token: "wrong", Folder: t.TempDir()}}
	if _, err := c.Run(context.Background(), ledger.NewFetched(), time.Now); err != ErrUnauthorized {
		t.Fatalf("err = %v", err)
	}
}

func TestStateRoundTrip(t *testing.T) {
	dir := t.TempDir()
	s, err := ledger.ReadFetched(dir)
	if err != nil || len(s.Legacy) != 0 || len(s.Tracks) != 0 {
		t.Fatal(s, err)
	}
	s.Record(track.File{Path: "a.mp3"}, time.Unix(5, 0))
	ledgertest.Save(t, dir, s)
	s2, _ := ledger.ReadFetched(dir)
	if !s2.Legacy["a.mp3"].Equal(time.Unix(5, 0)) {
		t.Fatal(s2)
	}
}

// TestRunReportsProgress protects the launcher's progress window: it hears
// each step of the plan before it starts, so "Track 2 of 3" is true.
func TestRunReportsProgress(t *testing.T) {
	fs := &fakeServer{files: map[string]string{
		"A - One.mp3": "one", "House/B - Two.mp3": "two!", "C - Three.mp3": "three",
	}}
	srv := httptest.NewServer(fs.handler(t))
	defer srv.Close()
	var got [][2]int
	c := &Client{Server: config.Server{URL: srv.URL, Token: "tok", Folder: t.TempDir()},
		Progress: func(done, total int) { got = append(got, [2]int{done, total}) }}
	if _, err := c.Run(context.Background(), ledger.NewFetched(), time.Now); err != nil {
		t.Fatal(err)
	}
	if want := [][2]int{{0, 3}, {1, 3}, {2, 3}}; fmt.Sprint(got) != fmt.Sprint(want) {
		t.Fatalf("progress %v, want %v", got, want)
	}
}

// A different local file with the same name is the DJ's own: it goes to the
// recycle bin whole, and only then does the server's copy take its place.
func TestDifferentLocalFileIsRecycledBeforeTheDownloadLands(t *testing.T) {
	fs := &fakeServer{files: map[string]string{"A - One.mp3": "from the server"}}
	srv := httptest.NewServer(fs.handler(t))
	defer srv.Close()
	dir := t.TempDir()
	dest := filepath.Join(dir, "A - One.mp3")
	os.WriteFile(dest, []byte("my edit"), 0o644)
	var atRecycle string
	c := &Client{Server: config.Server{URL: srv.URL, Token: "tok", Folder: dir},
		Recycle: func(p string) error {
			b, _ := os.ReadFile(p)
			atRecycle = p + "|" + string(b)
			return os.Remove(p)
		}}
	rep, err := c.Run(context.Background(), ledger.NewFetched(), time.Now)
	if err != nil || len(rep.Failed) != 0 {
		t.Fatalf("%+v %v", rep, err)
	}
	if atRecycle != dest+"|my edit" {
		t.Fatalf("recycled %q", atRecycle)
	}
	if got, _ := os.ReadFile(dest); string(got) != "from the server" {
		t.Fatalf("dest %q", got)
	}
}

func TestFailedRecycleKeepsTheLocalFile(t *testing.T) {
	fs := &fakeServer{files: map[string]string{"A - One.mp3": "from the server"}}
	srv := httptest.NewServer(fs.handler(t))
	defer srv.Close()
	dir := t.TempDir()
	dest := filepath.Join(dir, "A - One.mp3")
	os.WriteFile(dest, []byte("my edit"), 0o644)
	c := &Client{Server: config.Server{URL: srv.URL, Token: "tok", Folder: dir},
		Recycle: func(string) error { return fmt.Errorf("a deck has it loaded") }}
	rep, err := c.Run(context.Background(), ledger.NewFetched(), time.Now)
	if err != nil || rep.Failed["A - One.mp3"] == "" {
		t.Fatalf("%+v %v", rep, err)
	}
	if got, _ := os.ReadFile(dest); string(got) != "my edit" {
		t.Fatalf("dest %q", got)
	}
	if matches, _ := filepath.Glob(dest + ".part"); len(matches) != 0 {
		t.Fatalf("leftover parts %v", matches)
	}
}

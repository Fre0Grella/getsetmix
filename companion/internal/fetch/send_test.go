package fetch

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/Fre0Grella/getsetmix/companion/internal/config"
	"github.com/Fre0Grella/getsetmix/companion/internal/ledger"
	"github.com/Fre0Grella/getsetmix/companion/internal/track"
)

// TestSendUploadsTheOutbox protects tracks downloaded on this computer
// (docs/design/set-requests.md): each goes up once and is never downloaded
// back; one whose path the server gives another track stays here, is never
// written over, and is not offered again; one deleted here is forgotten.
func TestSendUploadsTheOutbox(t *testing.T) {
	home, folder := t.TempDir(), t.TempDir()
	old := time.Now().Add(-time.Minute)
	for name, body := range map[string]string{"Mine.mp3": "mine", "Both.mp3": "local"} {
		p := filepath.Join(folder, name)
		os.WriteFile(p, []byte(body), 0o644)
		os.Chtimes(p, old, old)
	}
	os.MkdirAll(filepath.Join(home, ledger.OutboxDir), 0o755)
	for name, path := range map[string]string{"1.json": "Mine.mp3", "2.json": "Both.mp3", "3.json": "Gone.mp3"} {
		data, _ := json.Marshal(ledger.Sent{Path: path, At: old})
		os.WriteFile(filepath.Join(home, ledger.OutboxDir, name), data, 0o644)
	}

	stored := map[string]string{}
	var downloads []string
	mux := http.NewServeMux()
	mux.HandleFunc("POST /api/link/upload", func(w http.ResponseWriter, r *http.Request) {
		p := r.URL.Query().Get("path")
		if p == "Both.mp3" {
			w.WriteHeader(http.StatusConflict)
			return
		}
		body, _ := io.ReadAll(r.Body)
		stored[p] = string(body)
		json.NewEncoder(w).Encode(track.File{Path: p, Size: int64(len(body)), ID: "id-" + p, Rev: 1})
	})
	mux.HandleFunc("GET /api/link/files", func(w http.ResponseWriter, r *http.Request) {
		l := track.Listing{Protocol: 2, Files: []track.File{
			{Path: "Both.mp3", Size: 6, ID: "id-server-both", Rev: 1}, // another track, same name
		}}
		for p, b := range stored {
			l.Files = append(l.Files, track.File{Path: p, Size: int64(len(b)), ID: "id-" + p, Rev: 1})
		}
		json.NewEncoder(w).Encode(l)
	})
	mux.HandleFunc("GET /api/link/file", func(w http.ResponseWriter, r *http.Request) {
		downloads = append(downloads, r.URL.Query().Get("path"))
		w.Write([]byte("server"))
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	run := func() Report {
		t.Helper()
		rep, _, err := RunLocked(context.Background(), home,
			config.Server{URL: srv.URL, Token: "tok", Folder: folder}, time.Now, nil)
		if err != nil {
			t.Fatal(err)
		}
		return rep
	}
	rep := run()
	if stored["Mine.mp3"] != "mine" || len(rep.Sent) != 1 || len(rep.Refused) != 1 {
		t.Fatalf("stored %v, report %+v", stored, rep)
	}
	if got, _ := os.ReadFile(filepath.Join(folder, "Both.mp3")); string(got) != "local" {
		t.Fatalf("the local track was written over: %q", got)
	}
	out, _ := ledger.Outbox(home)
	if len(out) != 1 || out[0].Path != "Both.mp3" || !out[0].Refused {
		t.Fatalf("outbox after the run: %+v", out)
	}

	rep = run()
	if len(rep.Sent)+len(rep.Refused) != 0 || len(downloads) != 0 {
		t.Fatalf("second run: report %+v, downloads %v", rep, downloads)
	}
}

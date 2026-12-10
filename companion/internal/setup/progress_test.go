package setup

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
)

// TestProgressWindow protects the launcher's window: it shows the fetch's
// count, its button stops the wait, and no other page can press it.
func TestProgressWindow(t *testing.T) {
	p := NewProgress()
	srv := httptest.NewServer(p.handler("key"))
	defer srv.Close()

	if resp, _ := postJSON(t, http.DefaultClient, srv.URL+"/api/start", nil); resp.StatusCode != http.StatusForbidden {
		t.Fatalf("a stranger got %d", resp.StatusCode)
	}
	c := &http.Client{Jar: &cookieJar{}}
	resp, err := c.Get(srv.URL + "/progress.html?k=key")
	if err != nil || resp.StatusCode != http.StatusOK {
		t.Fatalf("page: %v %v", resp, err)
	}
	resp.Body.Close()

	p.Set(2, 5)
	resp, err = c.Get(srv.URL + "/api/progress")
	if err != nil {
		t.Fatal(err)
	}
	var s map[string]any
	json.NewDecoder(resp.Body).Decode(&s)
	resp.Body.Close()
	if s["done"] != 2.0 || s["total"] != 5.0 || s["waiting"] != false {
		t.Fatalf("progress %v", s)
	}

	select {
	case <-p.Stopped():
		t.Fatal("stopped before the button")
	default:
	}
	postJSON(t, c, srv.URL+"/api/start", map[string]any{})
	postJSON(t, c, srv.URL+"/api/start", map[string]any{}) // a second press must not panic
	select {
	case <-p.Stopped():
	default:
		t.Fatal("the button did not stop the wait")
	}
}

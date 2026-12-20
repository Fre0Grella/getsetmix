package appwindow

import (
	"errors"
	"runtime"

	webview "github.com/webview/webview_go"
)

// Cocoa windows live on the main thread, which main starts on.
func init() { runtime.LockOSThread() }

// firstWindow: macOS opens an app once and brings it to the front itself.
func firstWindow() bool { return true }

// newView opens a WKWebView window. WebKit keeps its data per app.
func newView(string) (view, error) {
	w := webview.New(false)
	if w == nil {
		return nil, errors.New("no WebKit window")
	}
	w.SetTitle("GetSetMix")
	w.SetSize(1200, 820, webview.HintNone)
	return w, nil
}

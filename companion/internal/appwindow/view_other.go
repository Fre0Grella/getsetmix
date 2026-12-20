//go:build !windows && !darwin

package appwindow

import "errors"

func firstWindow() bool { return true }

func newView(string) (view, error) {
	return nil, errors.New("the GetSetMix window is for Windows and macOS; run the app with run_local.py")
}

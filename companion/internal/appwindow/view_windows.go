package appwindow

import (
	"errors"
	"os"
	"unsafe"

	webview2 "github.com/jchv/go-webview2"
	"golang.org/x/sys/windows"
)

const title = "GetSetMix"

var (
	user32        = windows.NewLazySystemDLL("user32.dll")
	findWindow    = user32.NewProc("FindWindowW")
	isIconic      = user32.NewProc("IsIconic")
	showWindow    = user32.NewProc("ShowWindow")
	setForeground = user32.NewProc("SetForegroundWindow")
	sendMessage   = user32.NewProc("SendMessageW")
	messageBox    = user32.NewProc("MessageBoxW")
	dpiForSystem  = user32.NewProc("GetDpiForSystem")
	systemMetrics = user32.NewProc("GetSystemMetrics")
	extractIcon   = windows.NewLazySystemDLL("shell32.dll").NewProc("ExtractIconW")
)

// firstWindow holds a named mutex for as long as this process runs. A second
// start finds it, brings the open window to the front and opens nothing.
func firstWindow() bool {
	name, _ := windows.UTF16PtrFromString(`Local\GetSetMixWindow`)
	if _, err := windows.CreateMutex(nil, false, name); !errors.Is(err, windows.ERROR_ALREADY_EXISTS) {
		return true
	}
	t, _ := windows.UTF16PtrFromString(title)
	if hwnd, _, _ := findWindow.Call(0, uintptr(unsafe.Pointer(t))); hwnd != 0 {
		if minimised, _, _ := isIconic.Call(hwnd); minimised != 0 {
			_, _, _ = showWindow.Call(hwnd, 9) // SW_RESTORE
		}
		_, _, _ = setForeground.Call(hwnd)
	}
	return false
}

// newView opens a WebView2 window, with this program's icon.
func newView(dataDir string) (view, error) {
	width, height := size()
	w := webview2.NewWithOptions(webview2.WebViewOptions{DataPath: dataDir, AutoFocus: true,
		WindowOptions: webview2.WindowOptions{Title: title, Width: width, Height: height, Center: true}})
	if w == nil {
		alert("GetSetMix needs Microsoft Edge WebView2, part of Windows 11 and of an up-to-date " +
			"Windows 10.\n\nInstall it from https://go.microsoft.com/fwlink/p/?LinkId=2124703 " +
			"and open GetSetMix again.")
		return nil, errors.New("no WebView2 window: is the WebView2 runtime installed?")
	}
	if exe, err := os.Executable(); err == nil {
		path, _ := windows.UTF16PtrFromString(exe)
		if icon, _, _ := extractIcon.Call(0, uintptr(unsafe.Pointer(path)), 0); icon > 1 {
			for _, size := range []uintptr{0, 1} { // ICON_SMALL, ICON_BIG
				_, _, _ = sendMessage.Call(uintptr(w.Window()), 0x0080, size, icon) // WM_SETICON
			}
		}
	}
	return w, nil
}

// size is 1200×820 at 100% scaling, at most 85% of the screen: the
// program is DPI aware, so the library takes physical pixels.
func size() (uint, uint) {
	dpi, _, _ := dpiForSystem.Call()
	sw, _, _ := systemMetrics.Call(0) // SM_CXSCREEN
	sh, _, _ := systemMetrics.Call(1) // SM_CYSCREEN
	return uint(min(1200*dpi/96, sw*85/100)), uint(min(820*dpi/96, sh*85/100))
}

func alert(text string) {
	t, _ := windows.UTF16PtrFromString(text)
	c, _ := windows.UTF16PtrFromString(title)
	_, _, _ = messageBox.Call(0, uintptr(unsafe.Pointer(t)), uintptr(unsafe.Pointer(c)), 0x30) // MB_ICONWARNING
}

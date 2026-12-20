package setup

import (
	"archive/zip"
	"os"
	"path/filepath"
	"runtime"
	"testing"
)

type ent struct {
	name, body string
	mode       os.FileMode
}

func writeZip(t *testing.T, ents ...ent) string {
	t.Helper()
	p := filepath.Join(t.TempDir(), "app.zip")
	f, err := os.Create(p)
	if err != nil {
		t.Fatal(err)
	}
	zw := zip.NewWriter(f)
	for _, e := range ents {
		h := &zip.FileHeader{Name: e.name}
		h.SetMode(e.mode)
		w, _ := zw.CreateHeader(h)
		w.Write([]byte(e.body))
	}
	zw.Close()
	f.Close()
	return p
}

func oldApp(t *testing.T) string {
	dir := filepath.Join(t.TempDir(), "app")
	os.MkdirAll(filepath.Join(dir, "bin"), 0o755)
	os.WriteFile(filepath.Join(dir, "getsetmix"), []byte("old"), 0o755)
	os.WriteFile(filepath.Join(dir, "bin", "ffmpeg"), []byte("ff"), 0o755)
	return dir
}

func read(t *testing.T, p string) string {
	b, err := os.ReadFile(p)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

func TestInstallAppLandsTreeAndKeepsBin(t *testing.T) {
	dir := oldApp(t)
	z := writeZip(t,
		ent{"getsetmix/", "", os.ModeDir | 0o755},
		ent{"getsetmix/getsetmix", "new", 0o755},
		ent{"getsetmix/_internal/lib/x.so", "lib", 0o644},
	)
	if err := installApp(z, dir); err != nil {
		t.Fatal(err)
	}
	if read(t, filepath.Join(dir, "getsetmix")) != "new" || read(t, filepath.Join(dir, "_internal", "lib", "x.so")) != "lib" {
		t.Error("the new tree is not in place")
	}
	if read(t, filepath.Join(dir, "bin", "ffmpeg")) != "ff" {
		t.Error("bin did not survive the reinstall")
	}
	if runtime.GOOS != "windows" {
		if fi, _ := os.Stat(filepath.Join(dir, "getsetmix")); fi.Mode()&0o100 == 0 {
			t.Error("the exec bit was lost")
		}
	}
	for _, left := range []string{dir + ".new", dir + ".old"} {
		if _, err := os.Stat(left); err == nil {
			t.Errorf("%s left behind", left)
		}
	}
}

func TestInstallAppRefusesBadZips(t *testing.T) {
	good := ent{"getsetmix/getsetmix", "new", 0o755}
	cases := map[string][]ent{
		"dotdot":         {good, {"getsetmix/../evil", "x", 0o644}},
		"absolute":       {good, {"/evil", "x", 0o644}},
		"abs symlink":    {good, {"getsetmix/l", "/etc", os.ModeSymlink | 0o777}},
		"escape symlink": {good, {"getsetmix/_internal/l", "../../..", os.ModeSymlink | 0o777}},
	}
	for name, ents := range cases {
		t.Run(name, func(t *testing.T) {
			dir := oldApp(t)
			if err := installApp(writeZip(t, ents...), dir); err == nil {
				t.Fatal("zip was accepted")
			}
			if read(t, filepath.Join(dir, "getsetmix")) != "old" || read(t, filepath.Join(dir, "bin", "ffmpeg")) != "ff" {
				t.Error("old app was touched")
			}
			if _, err := os.Stat(dir + ".new"); err == nil {
				t.Error(".new left behind")
			}
		})
	}
}

func TestInstallAppTruncatedZipLeavesOldApp(t *testing.T) {
	dir := oldApp(t)
	z := writeZip(t, ent{"getsetmix/getsetmix", "new", 0o755})
	b, _ := os.ReadFile(z)
	os.WriteFile(z, b[:len(b)/2], 0o644)
	if err := installApp(z, dir); err == nil {
		t.Fatal("truncated zip was accepted")
	}
	if read(t, filepath.Join(dir, "getsetmix")) != "old" {
		t.Error("old app was touched")
	}
	if _, err := os.Stat(dir + ".new"); err == nil {
		t.Error(".new left behind")
	}
}

func TestInstallAppSymlinkInside(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("symlinks need a privilege on Windows")
	}
	dir := filepath.Join(t.TempDir(), "app")
	z := writeZip(t,
		ent{"getsetmix/_internal/a.so", "so", 0o644},
		ent{"getsetmix/_internal/a.so.1", "a.so", os.ModeSymlink | 0o777},
	)
	if err := installApp(z, dir); err != nil {
		t.Fatal(err)
	}
	if fi, err := os.Lstat(filepath.Join(dir, "_internal", "a.so.1")); err != nil || fi.Mode()&os.ModeSymlink == 0 {
		t.Error("symlink was not created as a symlink")
	}
}

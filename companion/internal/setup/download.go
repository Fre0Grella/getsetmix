package setup

import (
	"archive/zip"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"strings"
)

// asset is a file Setup downloads for "Just this computer": the GetSetMix
// app itself, and the ffmpeg and Deno it needs.
type asset struct {
	URL    string
	SHA256 string // empty for GetSetMix's own release files (same HTTPS source as Setup)
	// Extract lists the files to take out of a zip, by base name, into the
	// destination folder. Empty: the download is the file.
	Extract []string
}

// Tools pinned by checksum. Bump deliberately; `go test ./internal/setup`
// has a check that every pinned URL still answers (with -tools).
var tools = map[string]map[string][]asset{
	"windows/amd64": {
		"ffmpeg": {{
			URL:     "https://github.com/GyanD/codexffmpeg/releases/download/9.0.2/ffmpeg-9.0.2-essentials_build.zip",
			SHA256:  "60f467265b1e312373dbcd92200c2618a74850f98d3d078e94296bb3fa2047ba",
			Extract: []string{"ffmpeg.exe", "ffprobe.exe"},
		}},
		"deno": {{
			URL:     "https://github.com/denoland/deno/releases/download/v2.9.7/deno-x86_64-pc-windows-msvc.zip",
			SHA256:  "a0c3101b4158d1dfb7d6a78a7bf0f3de80c96bb423c152beec8beb22786f2238",
			Extract: []string{"deno.exe"},
		}},
	},
	"darwin/arm64": {
		"ffmpeg": {
			{
				URL:     "https://ffmpeg.martin-riedl.de/download/macos/arm64/1789931890_9.0.2/ffmpeg.zip",
				SHA256:  "c8ed4c4e6978a03c485edbfe4e0a5dc2380f8a30bba5150531b31b094492d924",
				Extract: []string{"ffmpeg"},
			},
			{
				URL:     "https://ffmpeg.martin-riedl.de/download/macos/arm64/1789931890_9.0.2/ffprobe.zip",
				SHA256:  "fcbe839537485eaee7a7a8bc5cbc0f90d53617e80943e8a5b2e31cb851197ea6",
				Extract: []string{"ffprobe"},
			},
		},
		"deno": {{
			URL:     "https://github.com/denoland/deno/releases/download/v2.9.7/deno-aarch64-apple-darwin.zip",
			SHA256:  "5cd46d6268f6f78f5d88bdc7159d20bd44cdaa4b3303474839f87ec6fe7ae25c",
			Extract: []string{"deno"},
		}},
	},
}

// appAsset is the GetSetMix release file for this platform, "" if none.
var appAssets = map[string]string{
	"windows/amd64": "getsetmix-windows-x64.zip",
	"darwin/arm64":  "getsetmix-macos-arm64.zip",
}

// installApp installs the app zip (one top folder) as the folder dir: it
// extracts into dir+".new", carries over dir/bin, then swaps. Any failure
// leaves the old dir as it was. The zip is untrusted: entries and symlinks
// must stay inside the folder.
// shortcut: checks links one by one, not a chain through a linked folder,
// and sets no size limit; upgrade if the zip ever comes from elsewhere.
func installApp(zipPath, dir string) (err error) {
	zr, err := zip.OpenReader(zipPath)
	if err != nil {
		return err
	}
	defer zr.Close()
	fresh, old := dir+".new", dir+".old"
	if err := os.RemoveAll(fresh); err != nil {
		return err
	}
	defer func() {
		if err != nil {
			os.RemoveAll(fresh)
		}
	}()
	if err := os.MkdirAll(fresh, 0o755); err != nil {
		return err
	}
	for _, f := range zr.File {
		if err := extractEntry(f, fresh); err != nil {
			return fmt.Errorf("%s: %w", f.Name, err)
		}
	}
	if err := os.RemoveAll(old); err != nil {
		return err
	}
	hadOld := true
	if err := os.Rename(dir, old); err != nil {
		if !os.IsNotExist(err) {
			return fmt.Errorf("can't replace the old app, close GetSetMix and try again: %w", err)
		}
		hadOld = false
	}
	if hadOld {
		err = os.RemoveAll(filepath.Join(fresh, "bin"))
		if _, serr := os.Stat(filepath.Join(old, "bin")); err == nil && serr == nil {
			err = os.Rename(filepath.Join(old, "bin"), filepath.Join(fresh, "bin"))
		}
	}
	if err == nil {
		err = os.Rename(fresh, dir)
	}
	if err != nil {
		if hadOld {
			if _, serr := os.Stat(filepath.Join(fresh, "bin")); serr == nil {
				_ = os.Rename(filepath.Join(fresh, "bin"), filepath.Join(old, "bin"))
			}
			_ = os.Rename(old, dir)
		}
		return err
	}
	os.RemoveAll(old)
	return nil
}

// extractEntry writes one zip entry under root, dropping its top folder.
func extractEntry(f *zip.File, root string) error {
	name := strings.TrimSuffix(f.Name, "/")
	if !fs.ValidPath(name) || !filepath.IsLocal(filepath.FromSlash(name)) {
		return errors.New("path leaves the folder")
	}
	_, rel, found := strings.Cut(name, "/")
	if !found {
		if f.FileInfo().IsDir() {
			return nil
		}
		return errors.New("file outside the top folder")
	}
	dst := filepath.Join(root, filepath.FromSlash(rel))
	mode := f.Mode()
	if mode.IsDir() {
		return os.MkdirAll(dst, 0o755)
	}
	if err := os.MkdirAll(filepath.Dir(dst), 0o755); err != nil {
		return err
	}
	rc, err := f.Open()
	if err != nil {
		return err
	}
	defer rc.Close()
	if mode&os.ModeSymlink != 0 {
		target, err := io.ReadAll(io.LimitReader(rc, 4096))
		if err != nil {
			return err
		}
		t := string(target)
		if strings.HasPrefix(t, "/") || strings.HasPrefix(t, `\`) || !filepath.IsLocal(filepath.FromSlash(path.Join(path.Dir(rel), t))) {
			return errors.New("symlink leaves the folder")
		}
		return os.Symlink(t, dst)
	}
	out, err := os.OpenFile(dst, os.O_CREATE|os.O_EXCL|os.O_WRONLY, mode.Perm()|0o600)
	if err != nil {
		return err
	}
	_, err = io.Copy(out, rc)
	if cerr := out.Close(); err == nil {
		err = cerr
	}
	return err
}

// fetchAsset downloads a into dir (verifying its checksum), calling progress
// with the fraction done. dest names the file when nothing is extracted.
func fetchAsset(ctx context.Context, a asset, dir, dest string, progress func(float64)) error {
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	tmp, err := os.CreateTemp(dir, ".download-*")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name())
	sum, err := download(ctx, a.URL, tmp, progress)
	if cerr := tmp.Close(); err == nil {
		err = cerr
	}
	if err != nil {
		return err
	}
	if a.SHA256 != "" && !strings.EqualFold(sum, a.SHA256) {
		return fmt.Errorf("%s: checksum mismatch (got %s), not using it", path.Base(a.URL), sum)
	}
	if len(a.Extract) == 0 {
		return replace(tmp.Name(), filepath.Join(dir, dest))
	}
	return extract(tmp.Name(), dir, a.Extract)
}

func download(ctx context.Context, url string, w io.Writer, progress func(float64)) (string, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return "", err
	}
	req.Header.Set("User-Agent", "GetSetMix-Setup")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("%s: HTTP %d", path.Base(url), resp.StatusCode)
	}
	h := sha256.New()
	pw := &progressWriter{total: resp.ContentLength, report: progress}
	if _, err := io.Copy(io.MultiWriter(w, h, pw), resp.Body); err != nil {
		return "", err
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}

type progressWriter struct {
	total, done int64
	last        float64
	report      func(float64)
}

func (p *progressWriter) Write(b []byte) (int, error) {
	p.done += int64(len(b))
	if p.report != nil && p.total > 0 {
		if f := float64(p.done) / float64(p.total); f-p.last >= 0.01 || f >= 1 {
			p.last = f
			p.report(f)
		}
	}
	return len(b), nil
}

// extract copies the named files (matched by base name, anywhere in the
// archive) out of a zip into dir.
func extract(zipPath, dir string, names []string) error {
	zr, err := zip.OpenReader(zipPath)
	if err != nil {
		return err
	}
	defer zr.Close()
	want := map[string]bool{}
	for _, n := range names {
		want[n] = true
	}
	for _, f := range zr.File {
		base := path.Base(f.Name)
		if !want[base] || f.FileInfo().IsDir() {
			continue
		}
		rc, err := f.Open()
		if err != nil {
			return err
		}
		err = installFrom(rc, dir, base)
		rc.Close()
		if err != nil {
			return err
		}
		delete(want, base)
	}
	if len(want) > 0 {
		var missing []string
		for n := range want {
			missing = append(missing, n)
		}
		return fmt.Errorf("%s doesn't contain %s", filepath.Base(zipPath), strings.Join(missing, ", "))
	}
	return nil
}

// installFrom writes what r holds to dir/name through a hidden ".name.part" file
// and then replaces dir/name with it. Not atomicfile.Write: the program being
// replaced may be running, which replace works around.
func installFrom(r io.Reader, dir, name string) error {
	tmp := filepath.Join(dir, "."+name+".part")
	out, err := os.OpenFile(tmp, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o755)
	if err == nil {
		_, err = io.Copy(out, r)
		if cerr := out.Close(); err == nil {
			err = cerr
		}
	}
	if err != nil {
		os.Remove(tmp)
		return err
	}
	return replace(tmp, filepath.Join(dir, name))
}

// replace moves src over dst, making it executable.
func replace(src, dst string) error {
	_ = os.Chmod(src, 0o755)
	if err := os.Rename(src, dst); err == nil {
		return nil
	}
	// Windows can't rename over a file; and the old one may be running.
	_ = os.Remove(dst + ".old")
	_ = os.Rename(dst, dst+".old")
	return os.Rename(src, dst)
}

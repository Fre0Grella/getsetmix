package ledger

import (
	"errors"
	"os"
	"path/filepath"
	"sync"
	"time"
)

// The two locks (docs/design/library.md, 4.6.1). fetch.lock means a fetch is
// running or fetched.json is being changed; sync.lock means an import into
// Rekordbox is running, and covers state.json and the backup folder. Taken
// in that order only: sync.lock first, then fetch.lock, which an import only
// tries. A fetch never waits for sync.lock while it holds fetch.lock, so the
// two cannot deadlock.
const (
	fetchLockFile = "fetch.lock"
	syncLockFile  = "sync.lock"
)

var (
	// ErrFetchRunning means another process holds fetch.lock.
	ErrFetchRunning = errors.New("another fetch is running")
	// ErrSyncRunning means another sync held sync.lock for longer than the
	// wait.
	ErrSyncRunning = errors.New("another sync is running")
)

// A holder that is gone leaves its lock file behind; a lock older than
// lockLimit is taken over. A holder refreshes its file every lockBeat, so a
// short limit is safe however long it runs. Variables so tests can shorten
// them.
var (
	lockLimit = 5 * time.Minute
	lockBeat  = time.Minute
	syncRetry = 250 * time.Millisecond
)

// heldFile is a lock file this process holds.
type heldFile struct {
	path string
	stop chan struct{}
	once sync.Once
}

// take creates the lock file at path, taking over an abandoned one, and
// keeps it fresh until Unlock. nil means another holder has it.
func take(path string) (*heldFile, error) {
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return nil, err
	}
	for range 2 {
		f, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o644)
		if err == nil {
			if err := f.Close(); err != nil {
				return nil, err
			}
			h := &heldFile{path: path, stop: make(chan struct{})}
			go h.beat(lockBeat)
			return h, nil
		}
		if !errors.Is(err, os.ErrExist) {
			return nil, err
		}
		info, serr := os.Stat(path)
		if serr != nil || time.Since(info.ModTime()) <= lockLimit {
			break
		}
		_ = os.Remove(path) // its holder is gone
	}
	return nil, nil
}

func (h *heldFile) beat(every time.Duration) {
	t := time.NewTicker(every)
	defer t.Stop()
	for {
		select {
		case <-h.stop:
			return
		case now := <-t.C:
			_ = os.Chtimes(h.path, now, now)
		}
	}
}

// Unlock releases the lock; later calls do nothing.
func (h *heldFile) Unlock() {
	h.once.Do(func() {
		close(h.stop)
		_ = os.Remove(h.path)
	})
}

// FetchLock is fetch.lock, held. Only through it can fetched.json be read
// for a change and written.
type FetchLock struct {
	*heldFile
	dir string
}

// LockFetch takes fetch.lock in dir, or returns ErrFetchRunning at once when
// another process holds it.
func LockFetch(dir string) (*FetchLock, error) {
	h, err := take(filepath.Join(dir, fetchLockFile))
	if err != nil {
		return nil, err
	}
	if h == nil {
		return nil, ErrFetchRunning
	}
	return &FetchLock{heldFile: h, dir: dir}, nil
}

// Load reads fetched.json, under the lock.
func (l *FetchLock) Load() (*Fetched, error) { return loadFetched(l.dir) }

// Save writes fetched.json, under the lock.
func (l *FetchLock) Save(s *Fetched) error { return s.save(l.dir) }

// ReadFetched is fetched.json as it is now, for a question only (status, or
// whether a sync has anything to do): no lock, since the file is replaced by
// a rename and a snapshot is always whole. Never save what it returns.
func ReadFetched(dir string) (*Fetched, error) { return loadFetched(dir) }

// SyncLock is sync.lock, held: one sync at a time. Only through it can
// state.json be read for a change and written.
type SyncLock struct {
	*heldFile
	dir string
}

// LockSync takes sync.lock in dir, waiting up to wait for a sync that holds
// it to end; then it returns ErrSyncRunning.
func LockSync(dir string, wait time.Duration) (*SyncLock, error) {
	path := filepath.Join(dir, syncLockFile)
	deadline := time.Now().Add(wait)
	for {
		h, err := take(path)
		if err != nil {
			return nil, err
		}
		if h != nil {
			return &SyncLock{heldFile: h, dir: dir}, nil
		}
		if !time.Now().Before(deadline) {
			return nil, ErrSyncRunning
		}
		time.Sleep(min(syncRetry, time.Until(deadline)))
	}
}

// Load reads state.json, under the lock.
func (l *SyncLock) Load() (*Synced, error) { return loadSynced(l.dir) }

// Save writes state.json, under the lock.
func (l *SyncLock) Save(s *Synced) error { return s.save(l.dir) }

// ReadSynced is state.json as it is now, for a question only (status, a dry
// run): no lock. Never save what it returns.
func ReadSynced(dir string) (*Synced, error) { return loadSynced(dir) }

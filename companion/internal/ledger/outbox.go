package ledger

import (
	"encoding/json"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"time"

	"github.com/Fre0Grella/getsetmix/companion/internal/atomicfile"
	"github.com/Fre0Grella/getsetmix/companion/internal/track"
)

// OutboxDir is where the GetSetMix app on this computer leaves one file per
// track it downloaded (docs/design/set-requests.md, 3.3). One file per track,
// so the app and the companion never write the same file; the companion
// changes them only under fetch.lock.
const OutboxDir = "outbox"

// Sent is one outbox file: a track downloaded here, for the server.
type Sent struct {
	Path string    `json:"path"` // relative to the tracks folder, "/"-separated
	At   time.Time `json:"at"`
	// Refused: the server has another track at Path, so this one stays here
	// only and fetch never writes over it.
	Refused bool `json:"refused,omitempty"`

	file string
}

// Outbox reads the outbox in dir. A file it cannot read is left for the
// next run.
func Outbox(dir string) ([]*Sent, error) {
	names, err := filepath.Glob(filepath.Join(dir, OutboxDir, "*.json"))
	if err != nil {
		return nil, err
	}
	var out []*Sent
	for _, name := range names {
		data, err := os.ReadFile(name)
		if err != nil {
			continue
		}
		s := &Sent{file: name}
		if json.Unmarshal(data, s) != nil || s.Path == "" {
			continue
		}
		out = append(out, s)
	}
	return out, nil
}

// Done removes the outbox file: the server has the track.
func (s *Sent) Done() error {
	if err := os.Remove(s.file); err != nil && !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	return nil
}

// Refuse records that the server has another track at Path.
func (s *Sent) Refuse() error {
	s.Refused = true
	return atomicfile.WriteJSON(s.file, s)
}

// Held is the set of outbox paths (track.PathKey) fetch must not write over.
func Held(out []*Sent) map[string]bool {
	held := map[string]bool{}
	for _, s := range out {
		held[track.PathKey(s.Path)] = true
	}
	return held
}

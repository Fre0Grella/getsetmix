package fetch

import (
	"context"
	"encoding/json"
	"errors"
	"io/fs"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"

	"github.com/Fre0Grella/getsetmix/companion/internal/audio"
	"github.com/Fre0Grella/getsetmix/companion/internal/ledger"
	"github.com/Fre0Grella/getsetmix/companion/internal/scan"
	"github.com/Fre0Grella/getsetmix/companion/internal/track"
)

// errTaken means the server has another track at the path.
var errTaken = errors.New("the server has another track at this path")

// send uploads the outbox, the tracks GetSetMix downloaded on this computer
// (docs/design/set-requests.md, 4.2), and records each as fetched, so it is
// never downloaded back. A track that fails stays in the outbox for the next
// run; the local file is never touched.
func (c *Client) send(ctx context.Context, state *ledger.Fetched, now func() time.Time, rep *Report) error {
	for _, s := range c.Outbox {
		if s.Refused || ctx.Err() != nil {
			continue
		}
		local, err := track.Local(c.Server.Folder, s.Path)
		if err != nil {
			rep.Failed[s.Path] = err.Error()
			continue
		}
		info, err := os.Stat(local)
		if errors.Is(err, fs.ErrNotExist) {
			_ = s.Done() // deleted here before it went up
			continue
		}
		if err != nil || now().Sub(info.ModTime()) < scan.SettleTime {
			continue
		}
		f, err := c.upload(ctx, s.Path, local, info.Size())
		switch {
		case errors.Is(err, ErrUnauthorized):
			return err
		case errors.Is(err, errTaken):
			rep.Refused = append(rep.Refused, s.Path)
			if err := s.Refuse(); err != nil {
				rep.Failed[s.Path] = err.Error()
			}
		case err != nil:
			rep.Failed[s.Path] = err.Error()
		default:
			var tags *track.Tags
			if t, err := audio.ReadTags(local); err == nil {
				tags = &t
			}
			state.Got(f, now(), tags)
			if err := s.Done(); err != nil {
				rep.Failed[s.Path] = err.Error()
			}
			rep.Sent = append(rep.Sent, s.Path)
		}
	}
	return nil
}

// upload sends one file; the server answers with its listing entry.
func (c *Client) upload(ctx context.Context, path, local string, size int64) (track.File, error) {
	var f track.File
	body, err := os.Open(local)
	if err != nil {
		return f, err
	}
	defer body.Close()
	u := strings.TrimRight(c.Server.URL, "/") + "/api/link/upload?" + url.Values{"path": {path}}.Encode()
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, u, body)
	if err != nil {
		return f, err
	}
	req.ContentLength = size
	resp, err := c.request(req)
	if err != nil {
		return f, err
	}
	defer resp.Body.Close()
	err = json.NewDecoder(resp.Body).Decode(&f)
	return f, err
}

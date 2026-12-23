package modeldiscovery

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"
)

const (
	maxResponseBytes = 8 << 20
	requestTimeout   = 12 * time.Second
)

func fetch(ctx context.Context, client *http.Client, endpoint, token string, headers http.Header, payload any) error {
	ctx, cancel := context.WithTimeout(ctx, requestTimeout)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return err
	}
	req.Header = headers
	req.Header.Set("Accept", "application/json")
	req.Header.Set("Authorization", "Bearer "+token)

	// Account credentials are scoped to the first-party catalog endpoint.
	direct := *client
	direct.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	resp, err := direct.Do(req)
	if err != nil {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		return errors.New("account catalog request failed")
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("account catalog HTTP status %d", resp.StatusCode)
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, maxResponseBytes+1))
	if err != nil {
		return fmt.Errorf("read account catalog: %w", err)
	}
	if len(data) > maxResponseBytes {
		return errors.New("account catalog exceeds size limit")
	}
	if err := json.Unmarshal(data, payload); err != nil {
		// JSON errors can include raw values from the upstream payload.
		return errors.New("invalid account catalog JSON")
	}
	return nil
}

func addModelID(seen map[string]bool, id string) error {
	if id == "" || len(id) > 160 || strings.ContainsFunc(id, func(r rune) bool {
		return !(r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z' || r >= '0' && r <= '9' || r == '-' || r == '_' || r == '.')
	}) {
		return errors.New("invalid model ID in account catalog")
	}
	key := strings.ToLower(id)
	if seen[key] {
		return errors.New("duplicate model ID in account catalog")
	}
	seen[key] = true
	return nil
}

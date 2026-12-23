package management

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/router-for-me/CLIProxyAPI/v8/internal/registry"
)

func TestRefreshProviderModelsV8(t *testing.T) {
	h := &Handler{}
	call := func(body string) *httptest.ResponseRecorder {
		rec := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(rec)
		c.Request = httptest.NewRequest(http.MethodPost, "/v8/management/credentials/models/refresh", strings.NewReader(body))
		h.RefreshProviderModelsV8(c)
		return rec
	}
	if rec := call(`{"provider":"claude"}`); rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("without a service: %d", rec.Code)
	}
	h.SetProviderModelsRefreshHook(func(_ context.Context, provider string) (registry.ProviderModelsRefresh, error) {
		if provider != "claude" {
			return registry.ProviderModelsRefresh{}, errors.New("not supported")
		}
		return registry.ProviderModelsRefresh{Provider: provider, Accounts: 2, Refreshed: 1}, nil
	})
	if rec := call(`{}`); rec.Code != http.StatusBadRequest {
		t.Fatalf("missing provider: %d", rec.Code)
	}
	if rec := call(`{"provider":"other"}`); rec.Code != http.StatusBadGateway || !strings.Contains(rec.Body.String(), "not supported") {
		t.Fatalf("failure: %d %s", rec.Code, rec.Body)
	}
	if rec := call(`{"provider":"claude"}`); rec.Code != http.StatusOK || rec.Body.String() != `{"provider":"claude","accounts":2,"refreshed":1}` {
		t.Fatalf("success: %d %s", rec.Code, rec.Body)
	}
}

package management

import (
	"context"
	"github.com/router-for-me/CLIProxyAPI/v8/internal/registry"
	cliproxyexecutor "github.com/router-for-me/CLIProxyAPI/v8/sdk/cliproxy/executor"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/MoeForge/moego/json"
	"github.com/gin-gonic/gin"
	coreauth "github.com/router-for-me/CLIProxyAPI/v8/sdk/cliproxy/auth"
)

func TestGetInFlightRequestsReturnsSnapshot(t *testing.T) {
	gin.SetMode(gin.TestMode)
	manager := coreauth.NewManager(nil, nil, nil)
	h := &Handler{authManager: manager}

	rec := httptest.NewRecorder()
	ginCtx, _ := gin.CreateTestContext(rec)
	ginCtx.Request = httptest.NewRequest(http.MethodGet, "/v8/management/observability/requests/in-flight", nil)

	h.GetInFlightRequests(ginCtx)

	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want %d body=%s", rec.Code, http.StatusOK, rec.Body.String())
	}

	var payload struct {
		InFlight        int64            `json:"in_flight"`
		OldestStartedAt string           `json:"oldest_started_at"`
		ByProvider      map[string]int64 `json:"by_provider"`
		ByCredential    map[string]int64 `json:"by_credential"`
	}
	if errUnmarshal := json.Unmarshal(rec.Body.Bytes(), &payload); errUnmarshal != nil {
		t.Fatalf("unmarshal response: %v", errUnmarshal)
	}
	if rec.Header().Get("Cache-Control") != "no-store" {
		t.Fatal("activity must not be cached")
	}
	if payload.ByCredential == nil {
		t.Fatal("expected an empty account map")
	}
	if payload.InFlight != 0 {
		t.Fatalf("in_flight = %d, want 0", payload.InFlight)
	}
}

func TestGetInFlightRequestsNilManager(t *testing.T) {
	gin.SetMode(gin.TestMode)
	h := &Handler{}

	rec := httptest.NewRecorder()
	ginCtx, _ := gin.CreateTestContext(rec)
	ginCtx.Request = httptest.NewRequest(http.MethodGet, "/v8/management/observability/requests/in-flight", nil)

	h.GetInFlightRequests(ginCtx)

	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want %d body=%s", rec.Code, http.StatusOK, rec.Body.String())
	}
	var payload struct {
		InFlight int64 `json:"in_flight"`
	}
	if errUnmarshal := json.Unmarshal(rec.Body.Bytes(), &payload); errUnmarshal != nil {
		t.Fatalf("unmarshal response: %v", errUnmarshal)
	}
	if payload.InFlight != 0 {
		t.Fatalf("in_flight = %d, want 0", payload.InFlight)
	}
}

// A fast local executor lets the request finish entirely between UI observations.
type activityTestExecutor struct{ coreauth.ProviderExecutor }

func (activityTestExecutor) Identifier() string { return "activity-test" }
func (activityTestExecutor) Execute(context.Context, *coreauth.Auth, cliproxyexecutor.Request, cliproxyexecutor.Options) (cliproxyexecutor.Response, error) {
	return cliproxyexecutor.Response{Payload: []byte(`{}`)}, nil
}

func TestGetInFlightRequestsRetainsShortRequest(t *testing.T) {
	gin.SetMode(gin.TestMode)
	m := coreauth.NewManager(nil, nil, nil)
	m.RegisterExecutor(activityTestExecutor{})
	const id = "activity-test-account"
	const model = "activity-test-model"
	_, err := m.Register(context.Background(), &coreauth.Auth{ID: id, Provider: "activity-test", Status: coreauth.StatusActive})
	if err != nil {
		t.Fatal(err)
	}
	registry.GetGlobalRegistry().RegisterClient(id, "activity-test", []*registry.ModelInfo{{ID: model}})
	t.Cleanup(func() { registry.GetGlobalRegistry().UnregisterClient(id) })
	_, err = m.Execute(context.Background(), []string{"activity-test"}, cliproxyexecutor.Request{Model: model}, cliproxyexecutor.Options{})
	if err != nil {
		t.Fatal(err)
	}
	h := &Handler{authManager: m}
	rec := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(rec)
	h.GetInFlightRequests(ctx)
	var payload inFlightResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &payload); err != nil {
		t.Fatal(err)
	}
	if payload.InFlight != 0 || len(payload.ByCredential) != 0 {
		t.Fatal("finished request reported as live")
	}
	until := payload.RecentByCredential[id]
	if !until.After(payload.ObservedAt) || until.Sub(payload.ObservedAt) > time.Minute {
		t.Fatalf("missing or incorrect grace deadline: %v", until)
	}
}

package management

import (
	"context"
	"encoding/json"
	"github.com/gin-gonic/gin"
	"github.com/router-for-me/CLIProxyAPI/v8/internal/usagehistory"
	"github.com/router-for-me/CLIProxyAPI/v8/sdk/cliproxy/usage"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestUsageWindow(t *testing.T) {
	now := time.Date(2026, 11, 29, 14, 37, 0, 0, time.UTC)

	from, to, step, ok := usageWindow("24h", now, 0)
	if !ok || step != time.Hour || !to.Equal(time.Date(2026, 11, 29, 15, 0, 0, 0, time.UTC)) || to.Sub(from) != 24*time.Hour {
		t.Fatalf("24h: %v → %v step %v", from, to, step)
	}

	// UTC+01:00: the local day ends at 23:00 UTC.
	from, to, step, ok = usageWindow("30d", now, time.Hour)
	if !ok || step != 24*time.Hour || !to.Equal(time.Date(2026, 11, 29, 23, 0, 0, 0, time.UTC)) || to.Sub(from) != 30*24*time.Hour {
		t.Fatalf("30d: %v → %v step %v", from, to, step)
	}

	// UTC-05:00 at 02:00 UTC is still the previous local day (ends 05:00 UTC on the 29th).
	_, to, _, _ = usageWindow("7d", time.Date(2026, 11, 29, 2, 0, 0, 0, time.UTC), -5*time.Hour)
	if !to.Equal(time.Date(2026, 11, 29, 5, 0, 0, 0, time.UTC)) {
		t.Fatalf("7d negative offset end = %v", to)
	}

	if _, _, _, ok := usageWindow("1y", now, 0); ok {
		t.Fatal("unknown range accepted")
	}
}

func TestGetUsageHistoryIncludesCanonicalTotalsAndCoverage(t *testing.T) {
	recorder := usagehistory.New(nil)
	previous := usageHistorySource
	usageHistorySource = func() *usagehistory.Recorder { return recorder }
	t.Cleanup(func() { usageHistorySource = previous })
	recorder.HandleUsage(context.Background(), usage.Record{
		Provider: "claude", AuthID: "account", RequestedAt: time.Now(),
		Detail: usage.Detail{TokenBreakdown: usage.NewIndependentTokenBreakdown(2, 1000, 100, 20, 10, 1132)},
	})
	gin.SetMode(gin.TestMode)
	router := gin.New()
	handler := &Handler{}
	router.GET("/history", handler.GetUsageHistoryV8)
	response := httptest.NewRecorder()
	router.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/history?range=24h", nil))
	if response.Code != http.StatusOK {
		t.Fatalf("status %d: %s", response.Code, response.Body.String())
	}
	var result struct {
		AccountingSince int64 `json:"accounting_since"`
		Accounts        []struct {
			Total usagehistory.Counts `json:"total"`
		} `json:"accounts"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &result); err != nil {
		t.Fatal(err)
	}
	if result.AccountingSince == 0 || len(result.Accounts) != 1 {
		t.Fatalf("missing coverage/accounts: %+v", result)
	}
	want := usagehistory.Counts{Requests: 1, Input: 1102, Output: 30, Cached: 1000, CacheWrite: 100, Total: 1132}
	if result.Accounts[0].Total != want {
		t.Fatalf("got %+v, want %+v", result.Accounts[0].Total, want)
	}
}

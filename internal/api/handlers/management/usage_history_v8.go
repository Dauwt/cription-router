package management

import (
	"net/http"
	"strconv"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/router-for-me/CLIProxyAPI/v8/internal/usagehistory"
)

// GET /v8/management/usage/history?range=24h|7d|30d|90d&utc_offset_minutes=60
//
// Per-account requests and tokens for the Activity page. Buckets: 24h → hourly, 7d → 6-hourly,
// 30d and 90d → daily. Day-aligned ranges use the caller's UTC offset so a "day" is a local day.

var usageHistorySource = usagehistory.Default

type usageRange struct {
	span time.Duration
	step time.Duration
}

var usageRanges = map[string]usageRange{
	"24h": {24 * time.Hour, time.Hour},
	"7d":  {7 * 24 * time.Hour, 6 * time.Hour},
	"30d": {30 * 24 * time.Hour, 24 * time.Hour},
	"90d": {90 * 24 * time.Hour, 24 * time.Hour},
}

// usageWindow returns [from, to) for a range. Hourly ranges end at the end of the current hour;
// others end at the end of the current local day.
func usageWindow(name string, now time.Time, offset time.Duration) (time.Time, time.Time, time.Duration, bool) {
	r, ok := usageRanges[name]
	if !ok {
		return time.Time{}, time.Time{}, 0, false
	}
	if r.step == time.Hour {
		end := now.UTC().Truncate(time.Hour).Add(time.Hour)
		return end.Add(-r.span), end, r.step, true
	}
	day := 24 * time.Hour
	localMidnight := now.UTC().Add(offset).Truncate(day).Add(-offset)
	end := localMidnight.Add(day)
	return end.Add(-r.span), end, r.step, true
}

func (h *Handler) GetUsageHistoryV8(c *gin.Context) {
	name := c.DefaultQuery("range", "24h")
	offsetMinutes, _ := strconv.Atoi(c.DefaultQuery("utc_offset_minutes", "0"))
	if offsetMinutes < -14*60 || offsetMinutes > 14*60 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid utc_offset_minutes"})
		return
	}
	from, to, step, ok := usageWindow(name, time.Now(), time.Duration(offsetMinutes)*time.Minute)
	if !ok {
		c.JSON(http.StatusBadRequest, gin.H{"error": "range must be 24h, 7d, 30d or 90d"})
		return
	}
	var ids []string
	if h.authManager != nil {
		for _, auth := range h.authManager.List() {
			if auth != nil {
				ids = append(ids, auth.ID)
			}
		}
	}
	result, err := usageHistorySource().Query(c.Request.Context(), from, to, step, ids)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"range":            name,
		"start":            result.Start,
		"bucket_seconds":   result.BucketSeconds,
		"buckets":          result.Buckets,
		"accounts":         result.Accounts,
		"persisted":        result.Persisted,
		"accounting_since": result.AccountingSince,
	})
}

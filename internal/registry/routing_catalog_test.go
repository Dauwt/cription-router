package registry

import (
	"context"
	"os"
	"path/filepath"
	"slices"
	"testing"
	"time"
)

func TestRoutingCatalogOverrides(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	modelsCatalogStore.mu.Lock()
	claudeBefore, codexBefore := modelsCatalogStore.claude, modelsCatalogStore.codex
	modelsCatalogStore.mu.Unlock()
	t.Cleanup(func() {
		modelsCatalogStore.mu.Lock()
		modelsCatalogStore.claude, modelsCatalogStore.codex = claudeBefore, codexBefore
		modelsCatalogStore.mu.Unlock()
	})
	baselineClaude := GetClaudeModels()
	baselinePro := GetCodexProModels()
	dir := t.TempDir()
	claudePath := filepath.Join(dir, "claude.json")
	codexPath := filepath.Join(dir, "codex.json")
	write := func(path, contents string) {
		t.Helper()
		if err := os.WriteFile(path, []byte(contents), 0600); err != nil {
			t.Fatal(err)
		}
	}
	write(claudePath, `{"claude":[{"id":"claude-new-test"}]}`)
	write(codexPath, `{"codex-plus":[{"id":"gpt-new-plus-test"}]}`)

	for _, entry := range []struct {
		updater  *catalogUpdater
		path     string
		provider string
	}{
		{claudeCatalogUpdater, claudePath, "claude"},
		{codexRoutingCatalogUpdater, codexPath, "codex"},
	} {
		status, err := entry.updater.refreshOnDemand(ctx, entry.path, nil)
		if err != nil || !slices.Contains(status.ChangedProviders, entry.provider) {
			t.Fatalf("%s refresh: %+v, %v", entry.provider, status, err)
		}
	}
	if got := GetClaudeModels(); len(got) != 1 || got[0].ID != "claude-new-test" {
		t.Fatalf("Claude override: %+v", got)
	}
	if findStaticModel(GetCodexPlusModels(), "gpt-new-plus-test") == nil || modelSectionChanged(baselinePro, GetCodexProModels()) {
		t.Fatal("Codex override did not apply only to Plus")
	}
	write(claudePath, `{"claude":[{"display_name":"missing ID"}]}`)
	if _, err := claudeCatalogUpdater.refreshOnDemand(ctx, claudePath, nil); err == nil {
		t.Fatal("invalid Claude catalog was accepted")
	}
	if findStaticModel(GetClaudeModels(), "claude-new-test") == nil {
		t.Fatal("failed refresh discarded the previous catalog")
	}

	claudeCatalogUpdater.configure(ctx, sharedCatalogSource)
	deadline := time.Now().Add(2 * time.Second)
	for modelSectionChanged(baselineClaude, GetClaudeModels()) {
		if time.Now().After(deadline) {
			t.Fatal("clearing the Claude override did not restore the shared models")
		}
		time.Sleep(time.Millisecond)
	}
}

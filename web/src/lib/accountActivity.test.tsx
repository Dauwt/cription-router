import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { queryKeys, useAccountActivity } from "./queries";

afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

it("clears stale activity when polling cannot update", () => {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(queryKeys.accountActivity, { by_credential: { a: 2 } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const { result } = renderHook(() => useAccountActivity(), { wrapper });
  expect(result.current).toEqual({ a: 2 });
  act(() => { vi.advanceTimersByTime(6_000); });
  expect(result.current).toBeUndefined();
  client.clear();
});

it("hides cached activity immediately after an update fails", async () => {
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Router offline")));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(queryKeys.accountActivity, { by_credential: { a: 1 } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const { result } = renderHook(() => useAccountActivity(), { wrapper });
  expect(result.current).toEqual({ a: 1 });
  await act(async () => { await client.refetchQueries({ queryKey: queryKeys.accountActivity }); });
  await waitFor(() => expect(result.current).toBeUndefined());
  client.clear();
});

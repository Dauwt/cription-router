import { afterEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ResetCreditsRow } from "./ResetCredits";
import { availableResets } from "../lib/quota";
import { ToastProvider } from "./ui";
import type { AccountQuota, Credential } from "../lib/api";

const account: Credential = {
  id: "a",
  name: "a.json",
  nickname: "Codex work",
  provider: "codex",
  disabled: false,
  unavailable: false,
};
const quota: AccountQuota = {
  auth_id: "a",
  name: "a.json",
  provider: "codex",
  supported: true,
  windows: [],
  observed_at: new Date().toISOString(),
  reset_credits: {
    available_count: 3,
    credits: [
      {
        id: "first",
        remaining: 1,
        expires_at: new Date(Date.now() + 86400000).toISOString(),
      },
      { id: "second", remaining: 2, expires_at: null },
    ],
  },
};
const clients: QueryClient[] = [];
function mount(a = account, q = quota) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  clients.push(client);
  client.setQueryData(["quota"], { accounts: [q] });
  render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <ResetCreditsRow account={a} quota={q} />
      </ToastProvider>
    </QueryClientProvider>,
  );
  return client;
}
afterEach(() => {
  cleanup();
  clients.forEach((c) => c.clear());
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

it("lists expiry and remaining resets, and sends nothing until confirmation", async () => {
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValue(new Response(JSON.stringify(quota)));
  vi.stubGlobal("fetch", fetcher);
  const client = mount();
  fireEvent.click(screen.getByRole("button", { name: /3 resets/ }));
  await screen.findByRole("button", { name: "Use reset 1" });
  expect(screen.getByText("2 resets")).toBeInTheDocument();
  expect(screen.getByText(/No expiry reported by the provider/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Use reset 1" }));
  expect(
    screen.getByRole("heading", { name: "Use this reset?" }),
  ).toBeInTheDocument();
  expect(fetcher).toHaveBeenCalledTimes(1);
  const updated = {
    ...quota,
    reset_credits: { available_count: 0, credits: [] },
  };
  fetcher.mockResolvedValue(
    new Response(JSON.stringify({ outcome: "reset", account: updated })),
  );
  fireEvent.click(screen.getByRole("button", { name: "Use reset" }));
  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
  const body = JSON.parse(String(fetcher.mock.calls[1]?.[1]?.body));
  expect(body).toMatchObject({
    auth_id: "a",
    credit_id: "first",
    confirmed: true,
  });
  expect(body.request_id).toMatch(/^[0-9a-f-]{36}$/);
  expect(client.getQueryData(["quota"])).toEqual({ accounts: [updated] });
});

it("keeps the claim ID across failed redemption and reopening the menu", async () => {
  const requests: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_path, options) => {
      if (options.method === "POST") {
        requests.push(JSON.parse(options.body).request_id);
        return new Response(
          JSON.stringify({ error: "Unconfirmed. Retry this request." }),
          { status: 502 },
        );
      }
      return new Response(JSON.stringify(quota));
    }),
  );
  mount();
  fireEvent.click(screen.getByRole("button", { name: /3 resets/ }));
  fireEvent.click(await screen.findByRole("button", { name: "Use reset 1" }));
  fireEvent.click(screen.getByRole("button", { name: "Use reset" }));
  await screen.findByText("Unconfirmed. Retry this request.");
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  fireEvent.click(screen.getByRole("button", { name: /3 resets/ }));
  fireEvent.click(await screen.findByRole("button", { name: "Use reset 1" }));
  fireEvent.click(screen.getByRole("button", { name: "Use reset" }));
  await waitFor(() => expect(requests).toHaveLength(2));
  expect(requests[1]).toBe(requests[0]);
});

it("shows missing data as unknown and prevents use for disabled accounts", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(new Response(JSON.stringify(quota))),
  );
  mount({ ...account, disabled: true });
  fireEvent.click(screen.getByRole("button", { name: /3 resets/ }));
  expect(
    await screen.findByRole("button", { name: "Use reset 1" }),
  ).toBeDisabled();
  expect(screen.getByText(/Switch it on to use a reset/)).toBeInTheDocument();
});

it("filters expired and invalid timestamps without inventing expiration dates", () => {
  expect(
    availableResets(
      [
        { id: "old", remaining: 1, expires_at: "2000-01-01T00:00:00Z" },
        { id: "bad", remaining: 1, expires_at: "bad" },
        { id: "empty", remaining: 0, expires_at: null },
        { id: "unknown", remaining: 2, expires_at: null },
      ],
      Date.now(),
    ).map((c) => c.id),
  ).toEqual(["unknown"]);
});

it("stays out of the way when the provider reports no resets", () => {
  vi.stubGlobal("fetch", vi.fn());
  mount(account, { ...quota, reset_credits: undefined });
  expect(screen.queryByRole("button", { name: /resets?/ })).toBeNull();
  cleanup();
  mount(account, {
    ...quota,
    reset_credits: { available_count: 0, credits: [] },
  });
  expect(screen.queryByRole("button", { name: /resets?/ })).toBeNull();
});

it("shows a retry row when the credit lookup failed", () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify(quota))));
  mount(account, {
    ...quota,
    reset_credits: {
      available_count: 0,
      credits: [],
      error: { kind: "failed", message: "Provider timed out" },
    },
  });
  expect(
    screen.getByRole("button", { name: /Saved resets unavailable/ }),
  ).toBeInTheDocument();
});

import { expect, it } from "vitest";
import { accountActivityCounts } from "./accountActivity";

const observed = "2026-12-03T12:00:00Z";
const until = "2026-12-03T12:01:00Z";
it("preserves short requests between polls and expires the grace period", () => {
  const activity = { by_credential: {}, observed_at: observed, recent_by_credential: { a: until } };
  expect(accountActivityCounts(activity, 0)).toEqual({ a: 0 });
  expect(accountActivityCounts(activity, 59_999)).toEqual({ a: 0 });
  expect(accountActivityCounts(activity, 60_000)).toEqual({});
});
it("keeps actual concurrency separate from recent use, including a stream longer than the buffer", () => {
  expect(accountActivityCounts({ by_credential: { a: 2 }, observed_at: observed, recent_by_credential: { a: until, b: until } }, 90_000)).toEqual({ a: 2 });
});
it("supports earlier routers and ignores invalid timestamps", () => {
  expect(accountActivityCounts({ by_credential: { a: 1 } }, 0)).toEqual({ a: 1 });
  expect(accountActivityCounts({ by_credential: {}, observed_at: observed, recent_by_credential: { b: "invalid" } }, 0)).toEqual({});
});

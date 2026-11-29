import { describe, expect, it } from "vitest";
import { generateClientKey, maskKey } from "./settings";

describe("generateClientKey", () => {
  it("makes long, prefixed, unique keys", () => {
    const a = generateClientKey();
    const b = generateClientKey();
    expect(a).toMatch(/^cr-[0-9A-Za-z]{40}$/);
    expect(a).not.toBe(b);
  });
  it("skips biased bytes", () => {
    let call = 0;
    // First batch is all 255 (rejected), then zeros.
    const key = generateClientKey((bytes) => bytes.fill(call++ === 0 ? 255 : 0));
    expect(key).toBe(`cr-${"0".repeat(40)}`);
  });
});

describe("maskKey", () => {
  it("keeps the start and end only", () => {
    expect(maskKey("cr-AbCdEfGhIjKlMnOpQrSt")).toBe("cr-AbCd…QrSt");
    expect(maskKey("short-key")).toBe("sh…");
  });
});

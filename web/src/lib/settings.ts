/** A new client API key: "cr-" + 40 random base62 characters (about 238 bits). */
export function generateClientKey(
  random: (bytes: Uint8Array<ArrayBuffer>) => Uint8Array = (bytes) => {
    crypto.getRandomValues(bytes);
    return bytes;
  },
): string {
  const alphabet = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
  const out: string[] = [];
  // Rejection sampling keeps every character equally likely.
  while (out.length < 40) {
    for (const byte of random(new Uint8Array(64))) {
      if (byte < 248 && out.length < 40) out.push(alphabet[byte % 62]!);
    }
  }
  return `cr-${out.join("")}`;
}

/** "cr-AbCd…wxyz": enough to tell keys apart without exposing them. */
export function maskKey(key: string): string {
  if (key.length <= 12) return `${key.slice(0, 2)}…`;
  return `${key.slice(0, 7)}…${key.slice(-4)}`;
}

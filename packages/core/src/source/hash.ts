/**
 * SHA-256 of the exact input bytes, as lowercase hex.
 *
 * This is the one place core needs a real cryptographic digest. It goes into
 * `provenance.sourceHash` and travels with every export, so a report shared in a
 * pull request can be checked against the lockfile it claims to describe.
 *
 * Async because `crypto.subtle` is async. The instance ids in `identity.ts` use
 * a fast non-cryptographic hash instead, since they run per node.
 */
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const view = new Uint8Array(digest);
  let hex = "";
  for (const byte of view) {
    hex += byte.toString(16).padStart(2, "0");
  }
  return hex;
}

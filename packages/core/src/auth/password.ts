/**
 * A password an admin hands to somebody.
 *
 * These accounts are created and recovered by an admin typing a password and
 * passing it on — read down a phone line, or written on a note. That is the
 * whole design brief: it has to survive being spoken and retyped, and it has
 * to be strong enough that doing so is still safe.
 *
 * Hence the alphabet and the grouping. No 0/O, no 1/l/I, because the cost of
 * a misread character is a second phone call, and hyphenated fours because
 * nobody reads sixteen unbroken characters aloud correctly.
 */

/** Unambiguous when spoken or written by hand. */
const ALPHABET = "abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const GROUPS = 4;
const PER_GROUP = 4;

/**
 * Sixteen characters of that alphabet is about 93 bits — far past guessing,
 * and far past the ten this platform asks for.
 *
 * Bytes above the largest whole multiple of the alphabet size are thrown
 * away rather than folded, so no character is very slightly likelier than
 * another. The same reasoning as the outreach token, and the same reason:
 * a modulo over a 256-value byte is not uniform over 57 letters.
 */
export function generateInitialPassword(): string {
  const need = GROUPS * PER_GROUP;
  const limit = Math.floor(256 / ALPHABET.length) * ALPHABET.length;
  let out = "";
  while (out.length < need) {
    const bytes = new Uint8Array(need - out.length + 8);
    globalThis.crypto.getRandomValues(bytes);
    for (const b of bytes) {
      if (out.length === need) break;
      if (b >= limit) continue;
      out += ALPHABET[b % ALPHABET.length];
    }
  }
  return Array.from({ length: GROUPS }, (_, i) => out.slice(i * PER_GROUP, (i + 1) * PER_GROUP)).join("-");
}

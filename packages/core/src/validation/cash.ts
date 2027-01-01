/** Nobody is sending a driver to a door for more than this. */
export const CASH_MAX = 10_000;

/** Up to five digits, then at most two decimals. Nothing else, ever. */
const SHAPE = /^\d{0,5}(\.\d{0,2})?$/;

/**
 * What a cash box is allowed to contain as it is being typed.
 *
 * Returns the value to keep, or null to refuse the keystroke outright.
 *
 * These boxes were type="number", which looks like it does this and does
 * not: type a word into one and the browser reports the value as empty
 * while leaving the word on the screen. So the field appeared to take a
 * string, the form read nothing, and the two disagreed with each other in
 * front of the user. Filtering the text ourselves is the only way the box
 * can refuse something and show that it refused it.
 *
 * A lone "." and a trailing "." are allowed through because they are
 * halfway to a real number; they are not valid amounts and the form's own
 * check still fails them.
 */
export function sanitizeCashInput(raw: string): string | null {
  if (raw === "") return "";
  if (!SHAPE.test(raw)) return null;
  const n = Number(raw);
  if (Number.isFinite(n) && n > CASH_MAX) return null;
  return raw;
}

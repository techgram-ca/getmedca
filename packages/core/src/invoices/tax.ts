const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * HST, as Ontario charges it.
 *
 * A constant rather than a setting: this is a rate set by legislation, not
 * a business decision, and every invoice GetMed raises is for a delivery
 * made in Ontario. If the rate ever moves, it moves here, and invoices for
 * past months move with it — which is why anything already paid should be
 * checked rather than assumed.
 */
export const HST_PERCENT = 13;

export function taxOn(subtotal: number): number {
  return round2((subtotal * HST_PERCENT) / 100);
}

/**
 * What a pharmacy owes, from what was delivered.
 *
 * The charges are what was agreed for the work; tax is added on top, never
 * carved out of them. A zone priced at $8 bills $8 plus tax, because that
 * is the figure the pharmacy configured and the one it sees everywhere else
 * in the product.
 */
export function withTax(subtotal: number): { subtotal: number; tax: number; total: number } {
  const net = round2(subtotal);
  const tax = taxOn(net);
  return { subtotal: net, tax, total: round2(net + tax) };
}

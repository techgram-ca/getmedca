/**
 * What a driver has to come away with, and what they said they did.
 *
 * Two of the handling flags describe a thing the driver carries back rather
 * than something they do at the door: money, and the paper prescription. Both
 * are easy to forget while juggling a bag and a signature, so the delivery
 * screen asks about each one before it will record the delivery — and then
 * records the answer, because "the driver said they never got it" is the whole
 * reason anyone goes looking later.
 */

import { formatCurrency } from "../format";

/** The order's obligations, as the delivery screen needs to know them. */
export type CollectionDuty = {
  /** Dollars owed at the door, or null when nothing is. */
  cash: number | null;
  prescription: boolean;
};

/** One driver's answer: picked up or not, and why not. */
export type CollectionAnswer = {
  collected: boolean | null;
  note: string | null;
};

export type CollectionAnswers = {
  cash: CollectionAnswer;
  prescription: CollectionAnswer;
};

/** The four columns proof_of_delivery stores. */
export type CollectionRecord = {
  collected_cash: boolean | null;
  collected_cash_note: string | null;
  collected_prescription: boolean | null;
  collected_prescription_note: string | null;
};

export const COLLECTION_NOTE_MAX = 300;

/** Whether this order owes money back. A zero amount is not a collection. */
export function owesCash(duty: Pick<CollectionDuty, "cash">): boolean {
  return duty.cash != null && duty.cash > 0;
}

/**
 * The badge for money due at the door, or null when none is.
 *
 * The same rule as owesCash, in the form a screen needs, because the two
 * drifted apart: owesCash has always known that zero is not a collection,
 * while every screen tested the amount for null alone and so rendered
 * "Collect $0.00" on orders where a pharmacy had typed a zero. A driver
 * reading that has to go and ask whether it means anything.
 *
 * Anything unparseable is treated as nothing rather than shown as NaN.
 */
export function cashTag(cash: number | string | null | undefined): string | null {
  if (cash == null || cash === "") return null;
  const n = Number(cash);
  return Number.isFinite(n) && n > 0 ? formatCurrency(n) : null;
}

/** Whether the delivery screen has anything to ask about at all. */
export function hasCollectionDuty(duty: CollectionDuty): boolean {
  return owesCash(duty) || duty.prescription;
}

function clean(note: string | null | undefined): string | null {
  const trimmed = (note ?? "").trim();
  return trimmed ? trimmed.slice(0, COLLECTION_NOTE_MAX) : null;
}

function resolveOne(owed: boolean, answer: CollectionAnswer | undefined): [boolean | null, string | null] {
  // Nothing was owed, so there is no question and no answer to keep. Null here
  // is "never asked", which is not the same as "no" — a report that counts
  // missed collections must not count these.
  if (!owed) return [null, null];
  const collected = answer?.collected ?? null;
  // The reason only means anything against a no. Keeping it after a yes would
  // leave stale text next to a settled answer.
  return [collected, collected === false ? clean(answer?.note) : null];
}

/**
 * The answers as they should be stored: nulled where nothing was owed, notes
 * kept only against a no. The order's own flags win over whatever the client
 * sent, so a driver cannot record a collection the order never asked for.
 */
export function resolveCollection(duty: CollectionDuty, answers: Partial<CollectionAnswers>): CollectionRecord {
  const [cash, cashNote] = resolveOne(owesCash(duty), answers.cash);
  const [script, scriptNote] = resolveOne(duty.prescription, answers.prescription);
  return {
    collected_cash: cash,
    collected_cash_note: cashNote,
    collected_prescription: script,
    collected_prescription_note: scriptNote,
  };
}

/**
 * What still needs filling in before the delivery screen will submit. The
 * driver is never blocked from completing a delivery they could not collect
 * on — they are only asked to say so, and to say why.
 */
export function collectionGaps(duty: CollectionDuty, answers: Partial<CollectionAnswers>): string[] {
  const gaps: string[] = [];
  const check = (owed: boolean, answer: CollectionAnswer | undefined, what: string) => {
    if (!owed) return;
    if (answer?.collected == null) gaps.push(`Say whether you collected the ${what}`);
    else if (answer.collected === false && !clean(answer.note)) gaps.push(`Say why the ${what} was not collected`);
  };
  check(owesCash(duty), answers.cash, "cash");
  check(duty.prescription, answers.prescription, "prescription");
  return gaps;
}

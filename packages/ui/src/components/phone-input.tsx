"use client";

import * as React from "react";
import { Input } from "./input";

/**
 * Ten digits, however somebody chooses to type them.
 *
 * One component because the rule has to be the same in nine places, and the
 * last time it was not — the Patients tab accepted anything from seven to
 * thirty characters while an order demanded a real number — the same person
 * ended up as two records with their phone written two ways.
 *
 * Separators are allowed and ignored. People say their own number as
 * "416 555 1234" or "(416) 555-1234", and a field that rejects the way
 * somebody says their number is a field they fight. Eleven digits beginning
 * with 1 count too: that is the same number wearing its country code.
 *
 * Only the shape is checked here. The server normalises to +1XXXXXXXXXX and
 * that is what is stored — nothing downstream ever sees what was typed.
 */
export const PHONE_PATTERN = "(\\+?1[\\s.\\-]?)?\\(?\\d{3}\\)?[\\s.\\-]?\\d{3}[\\s.\\-]?\\d{4}";

export const PHONE_HINT = "Ten digits.";

/** Whether this would pass. For enabling a button, never as the real check. */
export function isPhoneComplete(value: string): boolean {
  const digits = value.replace(/\D/g, "");
  return digits.length === 10 || (digits.length === 11 && digits.startsWith("1"));
}

export const PhoneInput = React.forwardRef<HTMLInputElement, React.ComponentPropsWithoutRef<typeof Input>>(
  function PhoneInput(props, ref) {
    return (
      <Input
        ref={ref}
        type="tel"
        inputMode="tel"
        autoComplete="tel"
        placeholder="(416) 555-0123"
        pattern={PHONE_PATTERN}
        title="Enter a 10-digit phone number, like (416) 555-0123"
        maxLength={20}
        {...props}
      />
    );
  },
);

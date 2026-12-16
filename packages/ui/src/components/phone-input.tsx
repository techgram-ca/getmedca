"use client";

import * as React from "react";
import { Input } from "./input";

/**
 * Ten digits, and only digits.
 *
 * One component because the rule has to hold in nine places, and the last
 * time it did not — the Patients tab accepting anything from seven to thirty
 * characters while an order demanded a real number — the same person ended
 * up as two records with their phone written two ways.
 *
 * Nothing but digits goes in. A placeholder showing "(416) 555-0123" invited
 * brackets and dashes that were then thrown away, which left people unsure
 * whether the field wanted them. It wants ten digits, it shows ten digits,
 * and it says so.
 *
 * A pasted number still works: separators are stripped as they arrive, and a
 * leading country code is dropped rather than eating two of the ten.
 * Storage is +1XXXXXXXXXX either way — nothing downstream sees what was
 * typed.
 */
export const PHONE_PATTERN = "\\d{10}";

export const PHONE_HINT = "Ten digits, no spaces or brackets.";

/** Whether this would pass. For enabling a button, never as the real check. */
export function isPhoneComplete(value: string): boolean {
  return /^\d{10}$/.test(value.replace(/\D/g, ""));
}

/**
 * What a field should hold, whatever was typed or pasted into it.
 *
 * The leading 1 goes whenever there are more than ten digits, not only at
 * exactly eleven — somebody typing their own number starting with the
 * country code passes through every length on the way, and a rule that only
 * fired at eleven left them with "1416555999" and a dropped last digit. No
 * Canadian area code begins with 1, so a leading 1 in front of a full number
 * is always the country code.
 */
export function phoneDigits(value: string): string {
  const digits = value.replace(/\D/g, "");
  const national = digits.length > 10 && digits.startsWith("1") ? digits.slice(1) : digits;
  return national.slice(0, 10);
}

export const PhoneInput = React.forwardRef<HTMLInputElement, React.ComponentPropsWithoutRef<typeof Input>>(
  function PhoneInput({ onChange, ...props }, ref) {
    return (
      <Input
        ref={ref}
        type="tel"
        inputMode="numeric"
        autoComplete="tel"
        placeholder="4165550123"
        pattern={PHONE_PATTERN}
        title="Ten digits, like 4165550123"
        // Generous on purpose: maxLength is applied by the browser BEFORE
        // this sees the value, so a tight cap would cut a formatted paste
        // mid-number and leave the wrong digits. The handler below is what
        // actually limits it to ten.
        maxLength={25}
        onChange={(e) => {
          // Rewritten before anyone sees it, so a controlled field and an
          // uncontrolled one behave the same and neither can hold a
          // character the server will not take.
          const cleaned = phoneDigits(e.target.value);
          if (e.target.value !== cleaned) e.target.value = cleaned;
          onChange?.(e);
        }}
        {...props}
      />
    );
  },
);

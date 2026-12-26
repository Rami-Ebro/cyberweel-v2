"use client";

import type { ComponentProps } from "react";
import { PHONE_ERROR_AR, PHONE_ERROR_EN, validatePhone } from "@/lib/partner-contact";

type Props = ComponentProps<"input"> & { arabic?: boolean; previousValue?: string | null };

/** Reject invalid input on the client without silently stripping letters.
 * Permit the existing value in edit forms; the server independently checks
 * the trusted persisted value. */
export function PhoneInput({ arabic, previousValue, defaultValue, required, onInput, onInvalid, ...props }: Props) {
  const previous = previousValue ?? (typeof defaultValue === "string" ? defaultValue : undefined);
  function check(input: HTMLInputElement) {
    const result = validatePhone(input.value, { required, previous });
    input.setCustomValidity(result.ok ? "" : (arabic ?? document.documentElement.lang !== "en") ? PHONE_ERROR_AR : PHONE_ERROR_EN);
  }
  return <input
    {...props}
    type="tel"
    inputMode="tel"
    autoComplete={props.autoComplete ?? "tel"}
    defaultValue={defaultValue}
    required={required}
    onInput={(event) => { check(event.currentTarget); onInput?.(event); }}
    onInvalid={(event) => { check(event.currentTarget); onInvalid?.(event); }}
  />;
}

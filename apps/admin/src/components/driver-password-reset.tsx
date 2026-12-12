"use client";

import { PasswordResetButton } from "./password-reset-button";
import { resetDriverPassword } from "@/lib/actions/drivers";

export function DriverPasswordReset({ driverId, name }: { driverId: string; name: string }) {
  return <PasswordResetButton name={name} reset={() => resetDriverPassword(driverId)} />;
}

"use client";

import { PasswordResetButton } from "./password-reset-button";
import { resetManagerPassword } from "@/lib/actions/managers";

export function ManagerPasswordReset({ managerId, name }: { managerId: string; name: string }) {
  return <PasswordResetButton name={name} reset={() => resetManagerPassword(managerId)} />;
}

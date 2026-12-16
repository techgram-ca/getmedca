"use client";

import { useRouter } from "next/navigation";
import { useActionState, useEffect } from "react";
import { Button, Card, CardContent, Field, FormError, Input, PHONE_HINT, PhoneInput, toast } from "@getmed/ui";
import { createManager, type ManagerState } from "@/lib/actions/managers";

export function ManagerForm() {
  const router = useRouter();
  const [state, action, pending] = useActionState<ManagerState, FormData>(createManager, null);
  useEffect(() => {
    if (state?.id) {
      toast.success("Manager created");
      router.push("/managers");
    }
  }, [state, router]);
  return (
    <form action={action}>
      <Card><CardContent className="space-y-4">
        <FormError message={state?.error} title="Manager not created" />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Full name" htmlFor="name" required className="sm:col-span-2"><Input id="name" name="name" required /></Field>
          <Field label="Phone" htmlFor="phone" required hint={PHONE_HINT}><PhoneInput id="phone" name="phone" required /></Field>
          <Field label="Email (login)" htmlFor="email" required><Input id="email" name="email" type="email" required /></Field>
          <Field
            label="Initial password"
            htmlFor="password"
            required
            hint="At least 10 characters. Share it securely; they can change it in the manager app."
            className="sm:col-span-2"
          >
            <Input id="password" name="password" type="text" autoComplete="off" required minLength={10} />
          </Field>
        </div>
        <Button type="submit" loading={pending} loadingText="Creating manager…" size="lg">Create manager</Button>
      </CardContent></Card>
    </form>
  );
}

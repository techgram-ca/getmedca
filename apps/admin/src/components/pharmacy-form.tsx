"use client";

import { useRouter } from "next/navigation";
import { useActionState, useEffect } from "react";
import { Alert, Button, Card, CardContent, Field, FormError, Input, toast } from "@getmed/ui";
import { createPharmacy, type NewPharmacyState } from "@/lib/actions/pharmacies";

/**
 * The three things a pharmacy needs to sign in. Everything else about them
 * is theirs to enter, in the wizard, exactly as if they had signed up
 * themselves.
 */
export function PharmacyForm() {
  const router = useRouter();
  const [state, action, pending] = useActionState<NewPharmacyState, FormData>(createPharmacy, null);
  useEffect(() => {
    if (state?.id) {
      toast.success("Pharmacy account created");
      router.push(`/pharmacies/${state.id}`);
    }
  }, [state, router]);
  return (
    <form action={action}>
      <Card>
        <CardContent className="space-y-4">
          <FormError message={state?.error} title="Pharmacy not created" />
          <Alert tone="info">
            The account is created already confirmed, so no email is sent and there is no link to click. Give the
            pharmacy the address and password, and they do the rest of the onboarding themselves after signing in.
          </Alert>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label="Pharmacy name"
              htmlFor="name"
              required
              hint="They can change it in the first step of onboarding."
              className="sm:col-span-2"
            >
              <Input id="name" name="name" required minLength={2} />
            </Field>
            <Field label="Email (login)" htmlFor="email" required>
              <Input id="email" name="email" type="email" required autoComplete="off" />
            </Field>
            <Field label="Initial password" htmlFor="password" required hint="At least 10 characters.">
              <Input id="password" name="password" type="text" autoComplete="off" required minLength={10} />
            </Field>
          </div>
          <Button type="submit" loading={pending} loadingText="Creating account…" size="lg">
            Create pharmacy account
          </Button>
          <p className="text-xs text-ink-500">
            Share the password over the phone or another channel they already trust, and tell them to change it once
            they are in. It is not emailed and it is not shown again.
          </p>
        </CardContent>
      </Card>
    </form>
  );
}

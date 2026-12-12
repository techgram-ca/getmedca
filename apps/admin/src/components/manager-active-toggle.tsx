"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { Button, toast } from "@getmed/ui";
import { setManagerActive } from "@/lib/actions/managers";

/**
 * Takes a dispatcher off rota, or puts them back.
 *
 * Deliberately not a delete. Their login stops working at the next request,
 * and every order they assigned still points at a person who exists.
 */
export function ManagerActiveToggle({ managerId, active, name }: { managerId: string; active: boolean; name: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <Button
      size="sm"
      variant={active ? "outline" : "secondary"}
      disabled={pending}
      onClick={() =>
        start(async () => {
          const r = await setManagerActive(managerId, !active);
          if (r.ok) {
            toast.success(active ? `${name} can no longer sign in` : `${name} can sign in again`);
            router.refresh();
          } else toast.error(r.error);
        })
      }
    >
      {active ? "Deactivate" : "Reactivate"}
    </Button>
  );
}

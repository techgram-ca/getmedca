import Link from "next/link";
import { Plus, UserCog } from "lucide-react";
import { requireAdmin } from "@getmed/core/auth";
import { formatDate } from "@getmed/core/format";
import { Badge, Button, EmptyState, PageHeader, TBody, TD, TH, THead, TR, Table } from "@getmed/ui";
import { ManagerActiveToggle } from "@/components/manager-active-toggle";
import { ManagerPasswordReset } from "@/components/manager-password-reset";

export const dynamic = "force-dynamic";

export default async function ManagersPage() {
  const { db } = await requireAdmin();
  const { data: managers } = await db
    .from("managers")
    .select("*")
    .order("active", { ascending: false })
    .order("name");

  return (
    <div>
      <PageHeader
        title="Managers"
        description="Dispatch staff. They sign in at manager.getmed.ca to assign drivers and enter orders for pharmacies."
        actions={<Button asChild><Link href="/managers/new"><Plus /> New manager</Link></Button>}
      />
      {(managers ?? []).length === 0 ? (
        <EmptyState
          icon={<UserCog />}
          title="No managers yet"
          description="A manager handles the day's dispatch: grouping orders by pharmacy and giving them to drivers."
          action={<Button asChild><Link href="/managers/new">Create the first manager</Link></Button>}
        />
      ) : (
        <div className="surface overflow-hidden">
          <Table>
            <THead><TR><TH>Manager</TH><TH>Added</TH><TH>Status</TH><TH /></TR></THead>
            <TBody>
              {(managers ?? []).map((m) => (
                <TR key={m.id} className={m.active ? undefined : "opacity-60"}>
                  <TD>
                    <div className="font-medium">{m.name}</div>
                    <div className="text-xs text-ink-500">{m.phone} · {m.email}</div>
                  </TD>
                  <TD className="text-sm text-ink-600">{formatDate(m.created_at)}</TD>
                  <TD><Badge tone={m.active ? "success" : "neutral"}>{m.active ? "Active" : "Inactive"}</Badge></TD>
                  <TD>
                    <div className="flex justify-end gap-2">
                      <ManagerPasswordReset managerId={m.id} name={m.name} />
                      <ManagerActiveToggle managerId={m.id} active={m.active} name={m.name} />
                    </div>
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </div>
      )}
    </div>
  );
}

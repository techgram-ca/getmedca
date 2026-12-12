import { requireAdmin } from "@getmed/core/auth";
import { listAdminInvoices, listBilledMonths, monthId, summarise } from "@getmed/core/invoices";
import { PageHeader } from "@getmed/ui";
import { InvoicesTable } from "@/components/invoices-table";

export const dynamic = "force-dynamic";

/**
 * The month's billing run, one row per pharmacy.
 *
 * The month is the only control that comes back to the server — it decides
 * which rows exist. Searching narrows what is already in the browser, so
 * typing a pharmacy's name costs nothing.
 */
export default async function InvoicesPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const sp = await searchParams;
  const { db } = await requireAdmin();

  const months = await listBilledMonths(db);
  const month = sp.month && months.includes(sp.month) ? sp.month : (months[0] ?? monthId());
  const rows = await listAdminInvoices(db, month);

  return (
    <div>
      <PageHeader
        title="Pharmacy invoices"
        description="The same monthly totals each pharmacy sees, billed from delivery charges. Mark them paid here, and chase the ones that are not."
      />
      <InvoicesTable
        month={month}
        months={months}
        rows={rows}
        totals={summarise(rows)}
        pharmacyUrl={process.env.NEXT_PUBLIC_PHARMACY_URL ?? "https://pharmacy.getmed.ca"}
      />
    </div>
  );
}

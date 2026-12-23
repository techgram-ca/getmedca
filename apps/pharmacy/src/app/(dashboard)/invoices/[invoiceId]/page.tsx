import Link from "next/link";
import { notFound } from "next/navigation";
import { Download } from "lucide-react";
import { requirePharmacy } from "@getmed/core/auth";
import { formatCurrency, formatDate, shortId } from "@getmed/core/format";
import { HST_PERCENT, buildInvoice } from "@getmed/core/invoices";
import { zoneLabel } from "@getmed/core/pricing";
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, PageHeader, Stat, TBody, TD, TH, THead, TR, Table } from "@getmed/ui";

export default async function InvoiceDetail({ params }: { params: Promise<{ invoiceId: string }> }) {
  const { invoiceId } = await params;
  const { pharmacy, db } = await requirePharmacy();
  const inv = await buildInvoice(db, pharmacy.id, invoiceId);
  if (!inv) notFound();

  return (
    <div>
      <PageHeader
        title={`Invoice ${inv.id}`}
        description={`${formatDate(inv.periodStart, { dateStyle: "medium", timeStyle: undefined })} – ${formatDate(inv.periodEnd, { dateStyle: "medium", timeStyle: undefined })}`}
        actions={<Button asChild><a href={`/api/invoices/${inv.id}/pdf`}><Download /> Download PDF</a></Button>}
      />

      <div className="grid gap-4 sm:grid-cols-3">
        <Stat label="Delivered orders" value={inv.deliveredCount} />
        <Stat label="Delivery types used" value={inv.breakdown.length} hint="Set by GetMed per order" />
        <Stat label="Total owed" value={formatCurrency(inv.total)} tone="brand" hint={`Includes ${formatCurrency(inv.tax)} HST`} />
      </div>

      {/* Broken out rather than left inside one figure: a pharmacy claims
          the tax back, and cannot do that from a total it has to work
          backwards from. */}
      <Card className="mt-4">
        <CardContent className="space-y-1.5 text-sm">
          <p className="flex items-center justify-between">
            <span className="text-ink-600">Deliveries</span>
            <span className="font-medium tabular-nums">{formatCurrency(inv.subtotal)}</span>
          </p>
          <p className="flex items-center justify-between">
            <span className="text-ink-600">HST ({HST_PERCENT}%)</span>
            <span className="font-medium tabular-nums">{formatCurrency(inv.tax)}</span>
          </p>
          <p className="flex items-center justify-between border-t border-ink-100 pt-1.5 text-base font-semibold">
            <span>Total owed</span>
            <span className="tabular-nums text-brand-700">{formatCurrency(inv.total)}</span>
          </p>
          {inv.hstNumber ? (
            <p className="pt-1 text-xs text-ink-400">GetMed GST/HST registration {inv.hstNumber}</p>
          ) : null}
        </CardContent>
      </Card>

      <Card className="mt-6">
        <CardHeader><CardTitle>By delivery type</CardTitle></CardHeader>
        <CardContent className="p-0">
          <Table>
            <THead><TR><TH>Type</TH><TH>Deliveries</TH><TH>Rate</TH><TH className="text-right">Subtotal</TH></TR></THead>
            <TBody>
              {inv.breakdown.map((b) => (
                <TR key={b.type}>
                  <TD className="font-medium">{b.label}</TD>
                  <TD>{b.count}</TD>
                  <TD>{b.unitPrice != null ? formatCurrency(b.unitPrice) : <span className="text-ink-500">Mixed</span>}</TD>
                  <TD className="text-right font-semibold">{formatCurrency(b.subtotal)}</TD>
                </TR>
              ))}
              {inv.breakdown.length === 0 ? <TR><TD colSpan={4} className="text-center text-ink-500">No delivered orders this month.</TD></TR> : null}
            </TBody>
          </Table>
        </CardContent>
      </Card>

      <Card className="mt-6">
        <CardHeader><CardTitle>Every delivery</CardTitle></CardHeader>
        <CardContent className="p-0">
          <Table>
            <THead><TR><TH>Order</TH><TH>Delivered</TH><TH>Type</TH><TH className="text-right">Fee</TH></TR></THead>
            <TBody>
              {inv.lines.map((l) => (
                <TR key={l.orderId}>
                  <TD className="font-mono">
                    <Link href={`/orders/${l.orderId}`} className="hover:text-brand-700">{shortId(l.orderId)}</Link>
                    {/* The one line a pharmacy will not recognise, because
                        they did not raise it. */}
                    {l.source === "staff" ? <Badge tone="accent" className="ml-2 font-sans">raised by GetMed</Badge> : null}
                  </TD>
                  <TD>{formatDate(l.deliveredAt)}</TD>
                  <TD>{zoneLabel(l.type)}</TD>
                  <TD className="text-right">{formatCurrency(l.fee)}</TD>
                </TR>
              ))}
              {inv.lines.length === 0 ? <TR><TD colSpan={4} className="text-center text-ink-500">No delivered orders this month.</TD></TR> : null}
            </TBody>
          </Table>
        </CardContent>
      </Card>

      <Button asChild variant="link" className="mt-6"><Link href="/invoices">← All invoices</Link></Button>
    </div>
  );
}

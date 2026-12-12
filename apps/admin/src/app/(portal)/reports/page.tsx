import { requireAdmin } from "@getmed/core/auth";
import { formatCurrency } from "@getmed/core/format";
import { DELIVERY_ZONES, zoneLabel } from "@getmed/core/pricing";
import { Card, CardContent, CardHeader, CardTitle, PageHeader, Stat, TBody, TD, TH, THead, TR, Table } from "@getmed/ui";
import { ReportsCharts } from "@/components/reports-charts";

export const dynamic = "force-dynamic";

const WINDOW_DAYS = 90;

/**
 * Ninety days of trading, counted in the database.
 *
 * Every figure here used to be added up in this file from the raw rows, which
 * meant the page silently reported whatever fitted under PostgREST's row cap:
 * past about a thousand charges in the window, revenue simply stopped growing
 * and nothing said so. These rollups return one row per day, per pharmacy or
 * per delivery type instead, so the counts cannot be truncated however much
 * is traded underneath them.
 *
 * The window starts at a UTC midnight so the totals and the chart are the
 * same arithmetic — before, the stats counted a few ragged hours the chart
 * had no column for, and the two could disagree.
 */
export default async function ReportsPage() {
  const { db } = await requireAdmin();

  const start = new Date();
  start.setUTCHours(0, 0, 0, 0);
  start.setUTCDate(start.getUTCDate() - (WINDOW_DAYS - 1));
  const since = start.toISOString();

  const [daily, quality, byType, growth] = await Promise.all([
    db.rpc("report_daily_metrics", { p_since: since }),
    db.rpc("report_pharmacy_quality", { p_since: since }),
    db.rpc("report_revenue_by_type", { p_since: since }),
    db.from("pharmacy_approval_months").select("*").order("month"),
  ]);

  // A rollup that failed is not a zero. Reporting $0 of revenue because a
  // query errored is the same lie the row cap used to tell, so it is said
  // out loud instead.
  const failed = [
    daily.error ? "daily totals" : null,
    quality.error ? "pharmacy quality" : null,
    byType.error ? "revenue by delivery type" : null,
    growth.error ? "pharmacy growth" : null,
  ].filter((x): x is string => !!x);

  const series = (daily.data ?? []).map((d) => ({
    date: d.day,
    orders: d.orders_created,
    delivered: d.orders_delivered,
    revenue: Number(d.revenue),
    consultations: d.consultations,
  }));

  const totals = series.reduce(
    (a, d) => ({
      orders: a.orders + d.orders,
      delivered: a.delivered + d.delivered,
      revenue: a.revenue + d.revenue,
      consultations: a.consultations + d.consultations,
    }),
    { orders: 0, delivered: 0, revenue: 0, consultations: 0 },
  );
  const manualOrders = (daily.data ?? []).reduce((s, d) => s + d.orders_manual, 0);

  // Running total rather than a per-month count: the chart is "how many
  // pharmacies are on the platform", not "how many joined in March".
  const growthSeries: { month: string; approved: number }[] = [];
  for (const g of growth.data ?? []) {
    growthSeries.push({ month: g.month, approved: (growthSeries.at(-1)?.approved ?? 0) + g.approved });
  }

  const quality_ = (quality.data ?? []).map((q) => ({
    id: q.pharmacy_id,
    name: q.pharmacy_name ?? "—",
    total: q.total,
    delivered: q.delivered,
    rejected: q.rejected,
    timed_out: q.timed_out,
    cancelled: q.cancelled,
    declineRate: q.total ? (q.rejected + q.timed_out) / q.total : 0,
    cancelRate: q.total ? q.cancelled / q.total : 0,
  }));

  const revenueByBucket = new Map((byType.data ?? []).map((r) => [r.bucket, r]));
  const typeRows = [...DELIVERY_ZONES.map((t) => t.id), "uncategorised", "failed"]
    .filter((key) => revenueByBucket.has(key))
    .map((key) => {
      const r = revenueByBucket.get(key)!;
      return {
        key,
        label: key === "uncategorised" ? "Uncategorised" : key === "failed" ? "Failed attempts" : zoneLabel(key as never),
        count: r.deliveries,
        revenue: Number(r.revenue),
      };
    });

  return (
    <div>
      <PageHeader title="Reports" description={`Last ${WINDOW_DAYS} days.`} />

      {failed.length > 0 ? (
        <div className="mb-4 rounded-xl border border-danger-500/30 bg-danger-100 px-4 py-3 text-sm text-red-900">
          Could not load {failed.join(", ")}. The numbers below are incomplete — reload, and if it keeps happening the
          report rollups may not be installed on this database.
        </div>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Orders" value={totals.orders} hint={`${manualOrders} entered manually by pharmacies`} />
        <Stat label="Delivered" value={totals.delivered} />
        <Stat label="Revenue (flat fees)" value={formatCurrency(totals.revenue)} tone="brand" />
        <Stat label="Consultations" value={totals.consultations} />
      </div>

      <ReportsCharts series={series} growth={growthSeries} />

      <Card className="mt-6">
        <CardHeader><CardTitle>Revenue by delivery type</CardTitle></CardHeader>
        <CardContent className="p-0">
          <Table>
            <THead><TR><TH>Delivery type</TH><TH>Deliveries</TH><TH>Share</TH><TH className="text-right">Revenue</TH></TR></THead>
            <TBody>
              {typeRows.map((r) => (
                <TR key={r.key}>
                  <TD className="font-medium">{r.label}</TD>
                  <TD>{r.count}</TD>
                  <TD className="text-ink-500">{totals.revenue > 0 ? `${Math.round((r.revenue / totals.revenue) * 100)}%` : "—"}</TD>
                  <TD className="text-right font-semibold">{formatCurrency(r.revenue)}</TD>
                </TR>
              ))}
              {typeRows.length === 0 ? <TR><TD colSpan={4} className="text-center text-ink-500">No deliveries in range.</TD></TR> : null}
            </TBody>
          </Table>
        </CardContent>
      </Card>

      <Card className="mt-6">
        <CardHeader><CardTitle>Pharmacy quality</CardTitle></CardHeader>
        <CardContent className="p-0">
          <Table>
            <THead><TR><TH>Pharmacy</TH><TH>Orders</TH><TH>Delivered</TH><TH>Decline rate</TH><TH>Accept-then-cancel</TH></TR></THead>
            <TBody>
              {quality_.map((q) => (
                <TR key={q.id}>
                  <TD className="font-medium">{q.name}</TD>
                  <TD>{q.total}</TD>
                  <TD>{q.delivered}</TD>
                  <TD className={q.declineRate > 0.2 ? "text-danger-500" : ""}>
                    {Math.round(q.declineRate * 100)}%{" "}
                    <span className="text-xs text-ink-400">({q.rejected} rejected, {q.timed_out} timed out)</span>
                  </TD>
                  <TD className={q.cancelRate > 0.1 ? "text-danger-500" : ""}>
                    {Math.round(q.cancelRate * 100)}% <span className="text-xs text-ink-400">({q.cancelled})</span>
                  </TD>
                </TR>
              ))}
              {quality_.length === 0 ? <TR><TD colSpan={5} className="text-center text-ink-500">No orders in range.</TD></TR> : null}
            </TBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}

import Link from "next/link";
import { notFound } from "next/navigation";
import { EyeOff, FileText } from "lucide-react";
import { requireAdmin } from "@getmed/core/auth";
import { formatCurrency, formatDate } from "@getmed/core/format";
import { DAY_KEYS, DAY_LABELS, formatTime, type WeeklyHours } from "@getmed/core/hours";
import { countZoneAreas } from "@getmed/core/pricing";
import { mediaUrl } from "@getmed/core/storage";
import { Alert, Avatar, Badge, Button, Card, CardContent, CardHeader, CardTitle, PageHeader } from "@getmed/ui";
import { PharmacyStatusActions } from "@/components/pharmacy-status-actions";

export default async function PharmacyDetail({ params }: { params: Promise<{ pharmacyId: string }> }) {
  const { pharmacyId } = await params;
  const { db } = await requireAdmin();
  const { data: p } = await db.from("pharmacies").select("*").eq("id", pharmacyId).maybeSingle();
  if (!p) notFound();
  const [{ data: pharmacists }, { data: services }, { data: issues }, stats, taggedAreas, logoUrl] = await Promise.all([
    db.from("pharmacists").select("*").eq("pharmacy_id", p.id).order("is_main", { ascending: false }),
    db.from("pharmacy_services").select("*").eq("pharmacy_id", p.id),
    db.from("pharmacy_issues").select("issues(name)").eq("pharmacy_id", p.id),
    db.from("orders_admin").select("status").eq("pharmacy_id", p.id),
    countZoneAreas(db, p.id),
    // Only needs the path, which the row above already carried.
    mediaUrl(db, p.logo_path),
  ]);
  const hours = (p.hours ?? {}) as WeeklyHours;
  const counts = (stats.data ?? []).reduce<Record<string, number>>((acc, o) => ({ ...acc, [o.status]: (acc[o.status] ?? 0) + 1 }), {});
  const total = stats.data?.length ?? 0;

  return (
    <div>
      <PageHeader
        title={<span className="flex items-center gap-3"><Avatar src={logoUrl} name={p.name ?? "P"} size={40} className="rounded-lg" />{p.name ?? "Unnamed pharmacy"}<Badge tone={p.status === "approved" ? "success" : p.status === "pending" ? "warning" : "neutral"} className="capitalize">{p.status}</Badge></span>}
        // An account an admin created has no address and nothing submitted,
        // so "submitted —" under a blank address said nothing at all.
        description={
          p.submitted_at
            ? `${[p.address_line, p.city, p.postal_code].filter(Boolean).join(", ")} · submitted ${formatDate(p.submitted_at)}`
            : `Added ${formatDate(p.created_at)} · onboarding not submitted yet (step ${p.signup_step})`
        }
        actions={<PharmacyStatusActions pharmacyId={p.id} status={p.status} listed={p.listed} />}
      />
      {p.inactive_reason ? <p className="mb-4 rounded-lg bg-warning-100 px-3 py-2 text-sm text-amber-900">Inactive reason: {p.inactive_reason}</p> : null}
      {/* Approved and hidden is an easy state to forget a pharmacy is in — it
          looks live everywhere else on this page. */}
      {p.status === "approved" && !p.listed ? (
        <p className="mb-4 flex items-start gap-2 rounded-lg bg-warning-100 px-3 py-2 text-sm text-amber-900">
          <EyeOff className="mt-0.5 size-4 shrink-0" />
          Hidden from patient search. Its public page still loads for anyone with the link, but as a preview — ordering and
          consultations are disabled.
        </p>
      ) : null}
      <Alert tone={taggedAreas === 0 ? "warning" : "info"} className="mb-6">
        <span className="flex flex-wrap items-center justify-between gap-3">
          <span>
            {taggedAreas === 0
              ? "No delivery cities tagged. Every order would be priced by driving distance, and this pharmacy cannot be approved."
              : `${taggedAreas} postal ${taggedAreas === 1 ? "area" : "areas"} tagged across this pharmacy's delivery zones.`}
          </span>
          <Button asChild size="sm" variant="outline"><Link href={`/pricing/${p.id}`}>Edit pricing &amp; cities</Link></Button>
        </span>
      </Alert>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>Licensing</CardTitle></CardHeader>
          <CardContent className="grid gap-3 text-sm sm:grid-cols-2">
            {p.license_number || p.pic_name || p.license_doc_path ? (
              <>
                <Row k="Licence number" v={p.license_number ?? "—"} /><Row k="Issuing college" v={p.license_college ?? "—"} />
                <Row k="Pharmacist-in-charge" v={p.pic_name ?? "—"} /><Row k="PIC licence #" v={p.pic_license_number ?? "—"} />
                {p.license_doc_path ? (
                  <div className="sm:col-span-2"><Button asChild variant="outline" size="sm"><a href={`/api/pharmacies/${p.id}/file`} target="_blank" rel="noreferrer"><FileText /> Open licence document</a></Button></div>
                ) : null}
              </>
            ) : (
              // Signup stopped asking for this: finding an accreditation
              // certificate mid-registration was where applications died.
              // Flagging its absence on every single one would train whoever
              // reviews them to ignore a red warning, so it says what is true.
              <p className="text-ink-500 sm:col-span-2">
                Not collected at signup. Verify this pharmacy&apos;s accreditation with the Ontario College of
                Pharmacists before approving.
              </p>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Contact & operations</CardTitle></CardHeader>
          <CardContent className="grid gap-3 text-sm sm:grid-cols-2">
            <Row k="Phone" v={p.phone ?? "—"} /><Row k="Email" v={p.email ?? "—"} />
            {/* No delivery radius here. The pharmacy form stopped asking for
                it, and patient search stopped using distance cutoffs in 0025,
                so the stored number is whatever was typed before either
                change — showing it invites someone to act on a stale figure.
                The column stays; only the display is gone. */}
            <Row k="Typical delivery" v={p.estimated_delivery_time ?? "—"} />
            <Row k="Services" v={[p.offers_delivery && "Delivery", p.offers_transfer && "Transfers", p.offers_consultation && "Consultations"].filter(Boolean).join(", ") || "—"} />
            <Row k="Consultation topics" v={((issues ?? []) as unknown as { issues: { name: string } | null }[]).map((i) => i.issues?.name).filter(Boolean).join(", ") || "—"} />
            <div className="sm:col-span-2"><p className="text-xs uppercase tracking-wide text-ink-500">Hours</p><div className="mt-1 grid grid-cols-2 gap-x-4 text-xs">{DAY_KEYS.map((d) => { const h = hours[d]; return <p key={d} className="flex justify-between"><span>{DAY_LABELS[d]}</span><span>{!h || h.closed ? "Closed" : `${formatTime(h.open)}–${formatTime(h.close)}`}</span></p>; })}</div></div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Pharmacists ({pharmacists?.length ?? 0})</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-sm">{(pharmacists ?? []).map((s) => <p key={s.id}><span className="font-medium">{s.name}</span>{s.is_main ? <Badge tone="brand" className="ml-2">Main</Badge> : null}<span className="block text-xs text-ink-500">{s.credentials}</span></p>)}{!pharmacists?.length ? <p className="text-ink-500">None added.</p> : null}</CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Services ({services?.length ?? 0}) & quality</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-sm">
            {(services ?? []).map((s) => <p key={s.id} className="flex justify-between"><span>{s.name}</span><span className="text-ink-500">{s.price != null ? formatCurrency(s.price) : ""}</span></p>)}
            <div className="mt-3 border-t border-ink-100 pt-3 text-xs text-ink-600">
              <p>{total} orders total · {counts.delivered ?? 0} delivered</p>
              <p>Rejected {counts.rejected ?? 0} · Cancelled after accept {counts.cancelled ?? 0} · Timed out {counts.timed_out ?? 0}</p>
              {total ? <p className="mt-1">Decline rate {Math.round(((counts.rejected ?? 0) + (counts.timed_out ?? 0)) / total * 100)}% · Accept-then-cancel rate {Math.round((counts.cancelled ?? 0) / total * 100)}%</p> : null}
            </div>
          </CardContent>
        </Card>
      </div>
      <Button asChild variant="link" className="mt-6"><Link href="/pharmacies">← Pharmacies</Link></Button>
    </div>
  );
}

function Row({ k, v }: { k: string; v: React.ReactNode }) {
  return <div><p className="text-xs uppercase tracking-wide text-ink-500">{k}</p><div className="mt-0.5">{v}</div></div>;
}

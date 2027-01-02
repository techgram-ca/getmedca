import { requireAdmin } from "@getmed/core/auth";
import { NotFoundError } from "@getmed/core/errors";
import { buildInvoice, invoiceFileName, renderInvoicePdf } from "@getmed/core/invoices";
import { handler } from "@/lib/api";

/**
 * The pharmacy's own invoice, for an admin chasing it.
 *
 * The button here used to link to the pharmacy app's invoice page, which no
 * admin can open: that app signs you in as a pharmacy and shows you your
 * own invoices, so an admin following it landed on a sign-in screen for an
 * account they do not have. Same builder, same renderer, same bytes the
 * pharmacy downloads — only the gate differs.
 */
export const GET = handler(async (_req: Request, ctx: { params: Promise<{ pharmacyId: string; invoiceId: string }> }) => {
  const { pharmacyId, invoiceId } = await ctx.params;
  const { db } = await requireAdmin();
  const inv = await buildInvoice(db, pharmacyId, invoiceId);
  if (!inv) throw new NotFoundError("Invoice not found");
  const bytes = await renderInvoicePdf(inv);
  return new Response(new Uint8Array(bytes), {
    headers: {
      "content-type": "application/pdf",
      "content-disposition": `attachment; filename="${invoiceFileName(inv)}"`,
      "cache-control": "no-store",
    },
  });
});

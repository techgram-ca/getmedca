import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { formatCurrency, formatDate, shortId } from "../format";
import { zoneLabel } from "../pricing";
import { INVOICE_LOGO } from "./logo";
import { HST_PERCENT } from "./tax";
import type { InvoiceSummary } from "./summary";

/** Render a monthly invoice PDF (server-side, no browser needed). */
export async function renderInvoicePdf(inv: InvoiceSummary): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  let page = doc.addPage([612, 792]);
  const teal = rgb(0.05, 0.47, 0.45);
  const gray = rgb(0.4, 0.4, 0.4);
  // Set once the header below is drawn; continuation pages start at 740,
  // where there is no header to clear.
  let y = 740;

  const text = (s: string, x: number, size = 11, f = font, color = rgb(0.1, 0.1, 0.1)) => {
    page.drawText(s, { x, y, size, font: f, color });
  };

  // The wordmark on white, not reversed out of a coloured band. Two of its
  // three colours are dark — the teal half of "getmed" and the black
  // subtitle — so a teal band would swallow most of the mark, and a band
  // that bleeds to the paper's edge is ink a pharmacy pays for to file a
  // bill. The brand colour stays, as the rule under it.
  const logo = await doc.embedPng(INVOICE_LOGO.png);
  const logoW = 132;
  const logoH = (logoW * INVOICE_LOGO.height) / INVOICE_LOGO.width;
  const logoBottom = 792 - 44 - logoH;
  page.drawImage(logo, { x: 40, y: logoBottom, width: logoW, height: logoH });

  const caption = "Monthly delivery invoice";
  const captionSize = 11;
  page.drawText(caption, {
    x: 572 - font.widthOfTextAtSize(caption, captionSize),
    y: logoBottom + (logoH - captionSize) / 2,
    size: captionSize,
    font,
    color: gray,
  });
  // Measured off the mark rather than fixed, or the rule runs through the
  // "PHARMACY NETWORK" line under the wordmark.
  const ruleY = logoBottom - 16;
  page.drawLine({ start: { x: 40, y: ruleY }, end: { x: 572, y: ruleY }, thickness: 1.5, color: teal });

  // Clear of the rule rather than tucked under it: the pharmacy's own name
  // is the first thing read on the page and was sitting against the header.
  y = ruleY - 30;
  text(inv.pharmacyName, 40, 18, bold);
  y -= 22;
  text(`Invoice ${inv.id}`, 40, 11, font, gray);
  y -= 16;
  text(`Period: ${formatDate(inv.periodStart, { dateStyle: "medium", timeStyle: undefined })} – ${formatDate(inv.periodEnd, { dateStyle: "medium", timeStyle: undefined })}`, 40, 11, font, gray);
  y -= 36;

  text("Delivered orders", 40, 11, bold);
  text(String(inv.deliveredCount), 300, 11);
  y -= 18;
  // Broken out rather than buried in one figure: a pharmacy claims the tax
  // back, and cannot do that from a total it has to work backwards from.
  text("Subtotal", 40, 11);
  text(formatCurrency(inv.subtotal), 300, 11);
  y -= 16;
  text(`HST (${HST_PERCENT}%)`, 40, 11);
  text(formatCurrency(inv.tax), 300, 11);
  y -= 18;
  text("Total owed", 40, 13, bold);
  text(formatCurrency(inv.total), 300, 13, bold, teal);
  y -= 18;
  // Left off entirely when there is none, rather than printed as a label
  // with nothing after it.
  if (inv.hstNumber) {
    text(`GST/HST registration ${inv.hstNumber}`, 40, 9, font, gray);
    y -= 14;
  }
  y -= 18;

  // Breakdown by delivery type
  text("By delivery type", 40, 11, bold);
  y -= 16;
  text("Type", 40, 10, bold, gray);
  text("Deliveries", 240, 10, bold, gray);
  text("Rate", 350, 10, bold, gray);
  text("Subtotal", 460, 10, bold, gray);
  y -= 6;
  page.drawLine({ start: { x: 40, y }, end: { x: 572, y }, thickness: 0.5, color: gray });
  y -= 16;
  for (const row of inv.breakdown) {
    text(row.label, 40, 10);
    text(String(row.count), 240, 10);
    text(row.unitPrice != null ? formatCurrency(row.unitPrice) : "Mixed", 350, 10);
    text(formatCurrency(row.subtotal), 460, 10);
    y -= 16;
  }
  if (inv.breakdown.length === 0) {
    text("No deliveries this month.", 40, 10, font, gray);
    y -= 16;
  }
  y -= 20;

  text("Every delivery", 40, 11, bold);
  y -= 16;
  text("Order", 40, 10, bold, gray);
  text("Delivered", 240, 10, bold, gray);
  text("Type", 380, 10, bold, gray);
  text("Fee", 460, 10, bold, gray);
  y -= 6;
  page.drawLine({ start: { x: 40, y }, end: { x: 572, y }, thickness: 0.5, color: gray });
  y -= 16;

  for (const line of inv.lines) {
    if (y < 60) {
      page = doc.addPage([612, 792]);
      y = 740;
    }
    text(shortId(line.orderId), 40, 10);
    // Said on the line itself, not in a footnote: this is the one a pharmacy
    // will not recognise, because they did not raise it.
    if (line.source === "staff") text("raised by GetMed", 110, 8, font, gray);
    text(formatDate(line.deliveredAt), 240, 10);
    text(zoneLabel(line.type), 380, 10);
    text(formatCurrency(line.fee), 460, 10);
    y -= 16;
  }
  if (inv.lines.length === 0) text("No delivered orders this month.", 40, 10, font, gray);

  return doc.save();
}

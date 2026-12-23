/**
 * Everything a printed page needs and nothing a screen does.
 *
 * Sized in millimetres rather than pixels, because the output is paper. The
 * handling block is a black box and bold type rather than a colour: office
 * printers are mono more often than not, and "controlled substance" losing
 * its emphasis in the toner is not a risk worth running.
 */
const CSS = `
@page { size: letter; margin: 16mm; }
.slip { max-width: 150mm; margin: 0 auto; color: #000; font-size: 12pt; line-height: 1.45; }
.slip header { border-bottom: 1.5pt solid #000; padding-bottom: 4mm; margin-bottom: 4mm; }
.slip h1 { font-size: 20pt; font-weight: 700; margin: 0 0 2mm; }
.slip header p { margin: 0; font-size: 10.5pt; }
.slip .ref { display: flex; flex-wrap: wrap; gap: 6mm; font-size: 11pt; margin: 0 0 5mm; }
.slip section { margin: 0 0 5mm; break-inside: avoid; }
.slip h2 { font-size: 9pt; font-weight: 700; text-transform: uppercase; letter-spacing: .08em; margin: 0 0 1.5mm; }
.slip p { margin: 0 0 1mm; }
.slip .big { font-size: 15pt; font-weight: 700; }
.slip .wrap { white-space: pre-wrap; }
.slip .handling { border: 1.5pt solid #000; padding: 4mm; }
.slip .handling h2 { margin-bottom: 2mm; }
.slip .handling ul { margin: 0; padding-left: 5mm; }
.slip .handling li { font-weight: 700; margin-bottom: 1mm; }
.slip .handling li:last-child { margin-bottom: 0; }
@media screen {
  body { background: #f4f4f5; }
  .slip { background: #fff; margin: 8mm auto; padding: 10mm; box-shadow: 0 1px 6px rgba(0,0,0,.15); }
}
@media print {
  body { background: #fff; }
  .slip { margin: 0; padding: 0; box-shadow: none; }
}
`;

export default function PrintLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <style dangerouslySetInnerHTML={{ __html: CSS }} />
      {children}
    </>
  );
}

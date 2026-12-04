// Creates public/sample-annual-report.pdf: a small, made-up company report for demos and testing.
// Run: node scripts/make-sample-pdf.mjs
import { writeFileSync } from "node:fs";

const pages = [
  [
    "Arya Agritech Ltd - Annual Report FY 2025-26 (sample data, fictional company)",
    "",
    "Chairman's message",
    "FY 2025-26 was a record year. Total revenue rose 18% to Rs 1,240 crore,",
    "up from Rs 1,051 crore in FY 2024-25. Net profit grew 22% to Rs 156 crore.",
    "We served 2.4 lakh farmers across 9 states and launched our AI crop advisory app.",
  ],
  [
    "Financial highlights (Rs crore)",
    "",
    "Metric              FY 2024-25   FY 2025-26",
    "Revenue                 1,051        1,240",
    "EBITDA                    198          241",
    "Net profit                128          156",
    "Earnings per share (Rs)  12.8         15.6",
    "Dividend per share (Rs)   2.0          2.5",
    "",
    "Seeds contributed 46% of revenue, crop protection 38% and digital services 16%.",
  ],
  [
    "Key risks",
    "",
    "1. Monsoon risk: a weak monsoon could reduce seed demand by 10-15%.",
    "2. Raw material prices: crop protection input costs rose 9% this year.",
    "3. Receivables: dealer receivables increased to 74 days from 61 days.",
    "4. Regulation: new pesticide rules may require reformulating 6 products.",
    "",
    "Outlook: management targets 15% revenue growth in FY 2026-27.",
  ],
];

const esc = (s) => s.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
const objects = [];
const add = (body) => objects.push(body) && objects.length;

const fontId = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
const pagesId = objects.length + 1 + pages.length * 2; // reserved after page objects
const pageIds = [];
for (const lines of pages) {
  const content =
    "BT /F1 12 Tf 16 TL 60 770 Td " + lines.map((l) => `(${esc(l)}) Tj T*`).join(" ") + " ET";
  const contentId = add(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
  pageIds.push(
    add(
      `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 612 842] ` +
        `/Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${contentId} 0 R >>`
    )
  );
}
add(`<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageIds.length} >>`);
const catalogId = add(`<< /Type /Catalog /Pages ${pagesId} 0 R >>`);

let pdf = "%PDF-1.4\n";
const offsets = [];
objects.forEach((body, i) => {
  offsets.push(pdf.length);
  pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
});
const xref = pdf.length;
pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
pdf += offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("");
pdf += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;

writeFileSync(new URL("../public/sample-annual-report.pdf", import.meta.url), pdf, "latin1");
console.log("Wrote public/sample-annual-report.pdf");

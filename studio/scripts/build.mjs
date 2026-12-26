// Copies the PDF reader next to the site so textbooks are read in the browser.
import { cp, mkdir } from "node:fs/promises";
const from = "node_modules/pdfjs-dist";
await mkdir("public/vendor", { recursive: true });
for (const f of ["pdf.min.mjs", "pdf.worker.min.mjs"]) await cp(`${from}/build/${f}`, `public/vendor/${f}`);
for (const d of ["cmaps", "standard_fonts"]) await cp(`${from}/${d}`, `public/vendor/${d}`, { recursive: true });
await cp("node_modules/@fontsource/stix-two-text/files/stix-two-text-latin-600-normal.woff2", "public/vendor/stix-600.woff2");
await cp("node_modules/@fontsource/stix-two-text/files/stix-two-text-latin-400-normal.woff2", "public/vendor/stix-400.woff2");
await cp("node_modules/@fontsource-variable/atkinson-hyperlegible-next/files/atkinson-hyperlegible-next-latin-wght-normal.woff2", "public/vendor/atkinson.woff2");
console.log("PDF reader and fonts copied to public/vendor");

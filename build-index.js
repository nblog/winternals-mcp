/**
 * Pre-extracts text from AMD/Intel manuals into a JSON index for fast searching.
 * Run once: node build-index.js
 *
 * PDF discovery order (first hit wins):
 *   1. $MCP_MANUALS_DIR if the env var is set
 *   2. ./manuals/ next to this file  (preferred for repo users)
 *   3. ../references/cpu-internals/manuals/  (legacy sibling layout)
 *
 * The PDFs are NOT shipped in the repo — Intel/AMD copyrights forbid
 * redistribution, and they're ~80 MB combined. Drop them in ./manuals/
 * after cloning. See README.md for download links.
 */
import { readFileSync, writeFileSync, readdirSync, existsSync } from "fs";
import { join, basename } from "path";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

const SEARCH_PATHS = [
  process.env.MCP_MANUALS_DIR,
  join(import.meta.dirname, "manuals"),
  join(import.meta.dirname, "..", "references", "cpu-internals", "manuals"),
].filter(Boolean);

const MANUALS_DIR = SEARCH_PATHS.find(p => existsSync(p));
if (!MANUALS_DIR) {
  console.error("No manuals directory found. Looked in:");
  for (const p of SEARCH_PATHS) console.error(`  ${p}`);
  console.error("\nDrop AMD APM 24593.pdf, 24594.pdf, and the Intel SDM PDF in ./manuals/.");
  console.error("See README.md for download links.");
  process.exit(1);
}
console.log(`Using manuals from: ${MANUALS_DIR}`);

// VMCS-Layout.pdf can live next to the manuals or one directory up (legacy
// layout puts it next to ../references/cpu-internals/).
const VMCS_CANDIDATES = [
  join(MANUALS_DIR, "VMCS-Layout.pdf"),
  join(MANUALS_DIR, "..", "VMCS-Layout.pdf"),
];
const VMCS_PDF = VMCS_CANDIDATES.find(p => existsSync(p));

const INDEX_PATH = join(import.meta.dirname, "index.json");

const MANUAL_META = {
  "24593.pdf": {
    shortName: "amd-apm-vol2",
    title: "AMD64 Architecture Programmer's Manual Vol 2: System Programming",
    description: "SVM, VMCB, NPT, MSRs, paging, segmentation, interrupts, memory management"
  },
  "24594.pdf": {
    shortName: "amd-apm-vol3",
    title: "AMD64 Architecture Programmer's Manual Vol 3: General-Purpose and System Instructions",
    description: "Instruction reference: VMRUN, VMLOAD, VMSAVE, VMMCALL, CLGI, STGI, INVLPGA, SKINIT, etc."
  },
  "325462-sdm-vol-1-2abcd-3abcd.pdf": {
    shortName: "intel-sdm",
    title: "Intel 64 and IA-32 Architectures Software Developer's Manual (Combined)",
    description: "Intel VMX, EPT, VT-x, MSRs, instruction reference"
  },
  "VMCS-Layout.pdf": {
    shortName: "vmcs-layout",
    title: "VMCS Field Layout Reference",
    description: "Intel VMCS field encodings and layout"
  }
};

async function extractPdf(filePath) {
  console.log(`Extracting: ${basename(filePath)}...`);
  const data = new Uint8Array(readFileSync(filePath));
  const doc = await getDocument({ data, useSystemFonts: true }).promise;
  const totalPages = doc.numPages;
  const pages = [];

  for (let i = 1; i <= totalPages; i++) {
    if (i % 100 === 0) console.log(`  page ${i}/${totalPages}`);
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    const text = content.items.map(item => item.str).join(" ");
    pages.push(text);
  }

  doc.destroy();
  console.log(`  Done: ${totalPages} pages`);
  return pages;
}

async function main() {
  const index = { manuals: {}, buildTime: new Date().toISOString() };

  // Process manuals in the manuals directory
  const files = readdirSync(MANUALS_DIR).filter(f => f.endsWith(".pdf"));

  for (const file of files) {
    const meta = MANUAL_META[file];
    if (!meta) {
      console.log(`Skipping unknown file: ${file}`);
      continue;
    }
    const pages = await extractPdf(join(MANUALS_DIR, file));
    index.manuals[meta.shortName] = { ...meta, fileName: file, pages };
  }

  // VMCS layout (optional)
  if (VMCS_PDF) {
    try {
      const pages = await extractPdf(VMCS_PDF);
      const meta = MANUAL_META["VMCS-Layout.pdf"];
      index.manuals[meta.shortName] = { ...meta, fileName: "VMCS-Layout.pdf", pages };
    } catch (e) {
      console.log(`Skipping VMCS-Layout.pdf: ${e.message}`);
    }
  } else {
    console.log("VMCS-Layout.pdf not found — skipping (optional).");
  }

  writeFileSync(INDEX_PATH, JSON.stringify(index));
  const sizeMB = (Buffer.byteLength(JSON.stringify(index)) / 1024 / 1024).toFixed(1);
  console.log(`\nIndex written to ${INDEX_PATH} (${sizeMB} MB)`);
  console.log(`Manuals indexed: ${Object.keys(index.manuals).join(", ")}`);
}

main().catch(console.error);

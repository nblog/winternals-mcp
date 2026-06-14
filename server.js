/**
 * winternals-mcp — Windows internals & hypervisor reference MCP server.
 *
 * Provides searchable access to:
 *   - AMD APM Vol 2/3, Intel SDM, VMCS layout (PDF manuals)
 *   - Windows kernel structures, enums, APIs (phnt headers)
 *   - Windows syscall tables per-build (NT6 through Win11)
 *   - x86-64 paging structure reference (PTE/PDE/PDPE/PML4E bit layouts)
 *   - Control register reference (CR0, CR4, EFER)
 *   - MSR registry, CPUID leaves, VMCS field encodings, VM-exit decoders
 */
import { readFileSync, existsSync, readdirSync } from "fs";
import { join } from "path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const DIR = import.meta.dirname;
const PHNT_INCLUDE_DIR = join(DIR, "systeminformer", "phnt", "include");

// ─── Load indexes ───────────────────────────────────────────────────────────

function loadJson(name) {
  const p = join(DIR, name);
  if (!existsSync(p)) { console.error(`Missing index: ${name}`); return null; }
  return JSON.parse(readFileSync(p, "utf-8"));
}

console.error("Loading indexes...");
const manualIndex = loadJson("index.json");
const phntIndex = loadJson("phnt-index.json");
const syscallIndex = loadJson("syscall-index.json");
const pagingIndex = loadJson("paging-index.json");
const archIndex = loadJson("arch-index.json");
console.error(`  Manuals: ${manualIndex ? Object.keys(manualIndex.manuals).length : 0}`);
console.error(`  phnt entries: ${phntIndex ? phntIndex.entries.length : 0}`);
console.error(`  Syscall tables: ${syscallIndex ? Object.keys(syscallIndex.tables).length : 0}`);
console.error(`  Paging ref: ${pagingIndex ? "loaded" : "missing"}`);
console.error(`  Arch ref: ${archIndex ? `${archIndex.msrs.length} MSRs, ${archIndex.svm_exitcodes.length + archIndex.vmx_exit_reasons.length} exits, ${archIndex.cpuid_leaves.length} CPUID, ${archIndex.vmcs_fields.length} VMCS` : "missing"}`);

// ─── Helpers ────────────────────────────────────────────────────────────────

// Cache phnt file contents on first access. Files are small (~100KB-400KB
// each, ~3MB total) and the raw-grep fallback would otherwise re-read them.
const phntFileCache = new Map();
function readPhntFile(file) {
  if (phntFileCache.has(file)) return phntFileCache.get(file);
  const content = readFileSync(join(PHNT_INCLUDE_DIR, file), "utf-8");
  phntFileCache.set(file, content);
  return content;
}
function listPhntHeaders() {
  return readdirSync(PHNT_INCLUDE_DIR).filter(f => f.endsWith(".h"));
}
function grepPhnt(query, maxResults, contextBefore = 2, contextAfter = 10) {
  const q = query.toLowerCase();
  const results = [];
  for (const file of listPhntHeaders()) {
    const content = readPhntFile(file);
    if (!content.toLowerCase().includes(q)) continue; // fast skip
    const lines = content.split("\n");
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].toLowerCase().includes(q)) {
        const start = Math.max(0, i - contextBefore);
        const end = Math.min(lines.length, i + contextAfter);
        results.push(`// ${file}:${i + 1}\n${lines.slice(start, end).join("\n")}`);
        if (results.length >= maxResults) return results;
      }
    }
  }
  return results;
}

const SECTION_RE = /(?:^|\s)((?:\d{1,3}\.){1,4}\d{1,3})\s+([A-Z][A-Za-z\s\-\/\(\),]+)/g;

function buildSectionIndex(manual) {
  if (manual._sections) return manual._sections;
  const sections = [];
  for (let i = 0; i < manual.pages.length; i++) {
    const text = manual.pages[i];
    let match;
    SECTION_RE.lastIndex = 0;
    while ((match = SECTION_RE.exec(text)) !== null) {
      sections.push({ number: match[1], title: match[2].trim().substring(0, 120), page: i + 1 });
    }
  }
  manual._sections = sections;
  return sections;
}

function searchManual(manual, query, maxResults = 10) {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  const results = [];
  for (let i = 0; i < manual.pages.length; i++) {
    const page = manual.pages[i];
    const lower = page.toLowerCase();
    let score = 0, allMatch = true;
    const positions = []; // [{ term, indices: [...] }]
    for (const term of terms) {
      const idxs = [];
      let pos = 0;
      while ((pos = lower.indexOf(term, pos)) !== -1) { idxs.push(pos); pos += term.length; }
      if (!idxs.length) { allMatch = false; break; }
      score += idxs.length;
      positions.push({ term, indices: idxs });
    }
    if (!allMatch) continue;

    // For each term, pick the occurrence whose ±150-char window covers the most
    // *other* terms — gives a snippet that actually shows the conjunction in
    // context instead of repeating the page's opening line for every term.
    const ranges = [];
    for (const { term, indices } of positions) {
      let best = indices[0], bestCoverage = -1;
      for (const idx of indices) {
        const s = Math.max(0, idx - 150), e = Math.min(page.length, idx + term.length + 150);
        let coverage = 0;
        for (const other of positions) {
          if (other.term === term) continue;
          if (other.indices.some(oi => oi >= s && oi < e)) coverage++;
        }
        if (coverage > bestCoverage) { bestCoverage = coverage; best = idx; }
      }
      ranges.push({ s: Math.max(0, best - 150), e: Math.min(page.length, best + term.length + 150) });
    }
    // Merge overlapping ranges so we don't re-emit the same window twice.
    ranges.sort((a, b) => a.s - b.s);
    const merged = [];
    for (const r of ranges) {
      const last = merged[merged.length - 1];
      if (last && r.s <= last.e) last.e = Math.max(last.e, r.e);
      else merged.push({ ...r });
    }
    const snippet = merged.map(r => page.substring(r.s, r.e).replace(/\s+/g, " ")).join(" ... ");
    results.push({ page: i + 1, score, snippet });
  }
  results.sort((a, b) => b.score - a.score);
  return results.slice(0, maxResults);
}

// ─── Create server ──────────────────────────────────────────────────────────

const server = new McpServer({ name: "winternals-mcp", version: "1.0.0" });

// ═══════════════════════════════════════════════════════════════════════════
// MANUAL TOOLS (AMD APM, Intel SDM)
// ═══════════════════════════════════════════════════════════════════════════

server.tool("list_manuals",
  "List all indexed CPU manuals (AMD APM Vol 2/3, Intel SDM, VMCS layout)",
  {},
  async () => {
    const lines = Object.entries(manualIndex.manuals).map(([key, m]) =>
      `${key} (${m.fileName}, ${m.pages.length} pages)\n  ${m.title}\n  Topics: ${m.description}`
    );
    return { content: [{ type: "text", text: lines.join("\n\n") }] };
  }
);

server.tool("search",
  "Full-text AND search across AMD/Intel manuals. Returns pages with context snippets.",
  {
    query: z.string().describe("Search terms (all must match). E.g. 'VMCB clean bits', 'nested paging fault', 'VMMCALL'"),
    manual: z.string().optional().describe("Manual short name (e.g. 'amd-apm-vol2'). Omit to search all."),
    max_results: z.number().optional().describe("Max results (default 10)")
  },
  async ({ query, manual, max_results }) => {
    const maxResults = max_results || 10;
    const toSearch = manual ? { [manual]: manualIndex.manuals[manual] } : manualIndex.manuals;
    if (manual && !manualIndex.manuals[manual])
      return { content: [{ type: "text", text: `Unknown manual: ${manual}. Use list_manuals.` }] };
    const all = [];
    for (const [key, m] of Object.entries(toSearch))
      for (const r of searchManual(m, query, maxResults)) all.push({ manual: key, ...r });
    all.sort((a, b) => b.score - a.score);
    const top = all.slice(0, maxResults);
    if (!top.length) return { content: [{ type: "text", text: `No results for "${query}".` }] };
    const text = top.map(r => `[${r.manual} p.${r.page}] (score: ${r.score})\n${r.snippet}`).join("\n\n---\n\n");
    return { content: [{ type: "text", text: `Found ${all.length} matches for "${query}":\n\n${text}` }] };
  }
);

server.tool("read_page",
  "Read full text of specific page(s) from a manual. Max 20 pages.",
  {
    manual: z.string().describe("Manual short name"),
    start_page: z.number().describe("Start page (1-indexed)"),
    end_page: z.number().optional().describe("End page (inclusive, default=start_page)")
  },
  async ({ manual, start_page, end_page }) => {
    const m = manualIndex.manuals[manual];
    if (!m) return { content: [{ type: "text", text: `Unknown manual: ${manual}` }] };
    const s = Math.max(1, start_page), e = Math.min(m.pages.length, end_page || s);
    if (e - s + 1 > 20) return { content: [{ type: "text", text: "Max 20 pages at a time." }] };
    const pages = [];
    for (let i = s; i <= e; i++) pages.push(`=== ${m.title} — Page ${i}/${m.pages.length} ===\n\n${m.pages[i - 1]}`);
    return { content: [{ type: "text", text: pages.join("\n\n") }] };
  }
);

server.tool("list_sections",
  "List section headers from a manual. Filter by keyword or section number.",
  {
    manual: z.string().describe("Manual short name"),
    filter: z.string().optional().describe("Filter text (e.g. 'NPT', '15.20', 'SVM')")
  },
  async ({ manual, filter }) => {
    const m = manualIndex.manuals[manual];
    if (!m) return { content: [{ type: "text", text: `Unknown manual: ${manual}` }] };
    let sections = buildSectionIndex(m);
    if (filter) { const f = filter.toLowerCase(); sections = sections.filter(s => s.number.toLowerCase().includes(f) || s.title.toLowerCase().includes(f)); }
    const seen = new Set();
    sections = sections.filter(s => { if (seen.has(s.number)) return false; seen.add(s.number); return true; });
    if (!sections.length) return { content: [{ type: "text", text: `No sections found${filter ? ` matching "${filter}"` : ""}.` }] };
    return { content: [{ type: "text", text: sections.map(s => `${s.number} ${s.title} (p.${s.page})`).join("\n") }] };
  }
);

// Topic table covers AMD SVM (APM Vol 2/3) and Intel VMX (SDM).
// Each entry chooses a default manual; `manual` arg overrides.
const TOPIC_TABLE = {
  // AMD SVM
  vmcb: { manual: "amd-apm-vol2", query: "VMCB Virtual Machine Control Block" },
  npt: { manual: "amd-apm-vol2", query: "Nested Paging" },
  nestedpaging: { manual: "amd-apm-vol2", query: "Nested Paging" },
  svm: { manual: "amd-apm-vol2", query: "Secure Virtual Machine" },
  vmmcall: { manual: "amd-apm-vol3", query: "VMMCALL" },
  vmrun: { manual: "amd-apm-vol3", query: "VMRUN" },
  vmload: { manual: "amd-apm-vol3", query: "VMLOAD" },
  vmsave: { manual: "amd-apm-vol3", query: "VMSAVE" },
  intercepts: { manual: "amd-apm-vol2", query: "Intercept SVM" },
  exceptions: { manual: "amd-apm-vol2", query: "Exception Intercepts" },
  tlb: { manual: "amd-apm-vol2", query: "TLB Control SVM" },
  asid: { manual: "amd-apm-vol2", query: "ASID Address Space Identifier" },
  clgi: { manual: "amd-apm-vol3", query: "CLGI Global Interrupt" },
  stgi: { manual: "amd-apm-vol3", query: "STGI Global Interrupt" },
  skinit: { manual: "amd-apm-vol3", query: "SKINIT" },
  exitcode: { manual: "amd-apm-vol2", query: "EXITCODE VMEXIT" },
  eventinjection: { manual: "amd-apm-vol2", query: "Event Injection" },
  cleanbits: { manual: "amd-apm-vol2", query: "VMCB Clean Bits" },
  iopermissions: { manual: "amd-apm-vol2", query: "IO Permission Map" },
  nrip: { manual: "amd-apm-vol2", query: "nRIP Next RIP" },
  msrpm: { manual: "amd-apm-vol2", query: "MSR Permission Map MSRPM" },
  msrpermissions: { manual: "amd-apm-vol2", query: "MSR Permission Map MSRPM" },
  pausefilter: { manual: "amd-apm-vol2", query: "Pause Filter" },
  avic: { manual: "amd-apm-vol2", query: "AVIC Advanced Virtual Interrupt" },
  decode: { manual: "amd-apm-vol2", query: "Decode Assist" },
  exitinfo: { manual: "amd-apm-vol2", query: "EXITINFO EXITINTINFO" },

  // Intel VMX
  vmx: { manual: "intel-sdm", query: "VMX Virtual Machine Extensions" },
  vmcs: { manual: "intel-sdm", query: "VMCS Virtual Machine Control Structure" },
  ept: { manual: "intel-sdm", query: "Extended Page Tables EPT" },
  vmxon: { manual: "intel-sdm", query: "VMXON" },
  vmxoff: { manual: "intel-sdm", query: "VMXOFF" },
  vmlaunch: { manual: "intel-sdm", query: "VMLAUNCH" },
  vmresume: { manual: "intel-sdm", query: "VMRESUME" },
  vmread: { manual: "intel-sdm", query: "VMREAD" },
  vmwrite: { manual: "intel-sdm", query: "VMWRITE" },
  vmclear: { manual: "intel-sdm", query: "VMCLEAR" },
  vmptrld: { manual: "intel-sdm", query: "VMPTRLD" },
  vmptrst: { manual: "intel-sdm", query: "VMPTRST" },
  vmcall: { manual: "intel-sdm", query: "VMCALL" },
  invept: { manual: "intel-sdm", query: "INVEPT" },
  invvpid: { manual: "intel-sdm", query: "INVVPID" },
  vpid: { manual: "intel-sdm", query: "Virtual Processor Identifier VPID" },
  vmexit: { manual: "intel-sdm", query: "VM exit reason basic exit information" },
  vmentry: { manual: "intel-sdm", query: "VM entry checks loading" },
  postedinterrupt: { manual: "intel-sdm", query: "Posted-Interrupt processing" },
  apicv: { manual: "intel-sdm", query: "APIC virtualization" },
  unrestrictedguest: { manual: "intel-sdm", query: "Unrestricted Guest" },
  msrbitmap: { manual: "intel-sdm", query: "MSR bitmap" },
  iobitmap: { manual: "intel-sdm", query: "I/O bitmap" },

  // Cross-arch
  msr: { manual: "amd-apm-vol2", query: "Model Specific Register" },
  cr3: { manual: "amd-apm-vol2", query: "CR3 Control Register" },
  tsc: { manual: "amd-apm-vol2", query: "TSC Time Stamp Counter" },
  lbr: { manual: "amd-apm-vol2", query: "LBR Virtualization" },
};

const STOPWORDS = new Set(["the","a","an","of","and","or","for","to","in","on","is","at","by","as","with","from","into","via"]);

server.tool("lookup_topic",
  "Quick lookup for common SVM/VMX hypervisor topics with curated search queries. Covers AMD APM and Intel SDM.",
  {
    topic: z.string().describe("Topic key. AMD: vmcb, npt, svm, vmmcall, vmrun, vmload, vmsave, intercepts, clgi, stgi, exitcode, event_injection, clean_bits, nrip, msrpm, avic, decode, exitinfo. Intel: vmx, vmcs, ept, vmxon, vmlaunch, vmresume, vmread, vmwrite, vmclear, vmcall, invept, invvpid, vpid, vmexit, vmentry, posted_interrupt, apicv, unrestricted_guest, msr_bitmap, io_bitmap. Cross: msr, cr3, tsc, lbr."),
    manual: z.string().optional().describe("Override the manual to search (e.g. 'intel-sdm' to look up an AMD term in Intel context).")
  },
  async ({ topic, manual }) => {
    const t = topic.toLowerCase().replace(/[\s_-]+/g, "");
    const entry = TOPIC_TABLE[t];
    const query = entry?.query || topic;
    const manualKey = manual || entry?.manual || "amd-apm-vol2";
    const m = manualIndex.manuals[manualKey];
    if (!m) return { content: [{ type: "text", text: `Manual not indexed: ${manualKey}` }] };

    const results = searchManual(m, query, 15);
    if (!results.length) {
      for (const w of topic.split(/[\s_-]+/)) results.push(...searchManual(m, w, 5));
    }
    if (!results.length) return { content: [{ type: "text", text: `No results for "${topic}" in ${manualKey}.` }] };

    const sections = buildSectionIndex(m);
    const queryWords = query.toLowerCase().split(/\s+/).filter(w => w.length >= 3 && !STOPWORDS.has(w));
    const topicLower = topic.toLowerCase();
    const rel = sections.filter(s => {
      const tl = s.title.toLowerCase();
      return tl.includes(topicLower) || queryWords.some(w => tl.includes(w));
    });
    const seen = new Set();
    const deduped = rel.filter(s => { if (seen.has(s.number)) return false; seen.add(s.number); return true; }).slice(0, 20);

    let text = `Topic: ${topic}\nManual: ${manualKey}\nSearch: "${query}"\n\n`;
    if (deduped.length) text += `Relevant sections:\n${deduped.map(s => `  ${s.number} ${s.title} (p.${s.page})`).join("\n")}\n\n`;
    text += `Top pages:\n${results.slice(0, 8).map(r => `  p.${r.page} (score: ${r.score}): ${r.snippet.substring(0, 200)}...`).join("\n\n")}`;
    text += `\n\nUse read_page with manual="${manualKey}" to read full content.`;
    return { content: [{ type: "text", text }] };
  }
);

// ═══════════════════════════════════════════════════════════════════════════
// WINDOWS KERNEL STRUCTURES (phnt)
// ═══════════════════════════════════════════════════════════════════════════

server.tool("nt_struct",
  "Look up Windows kernel structures, enums, unions by name. Returns the full definition from phnt headers. Examples: EPROCESS, PEB, KTHREAD, MMPTE_HARDWARE, CLIENT_ID, SYSTEM_INFORMATION_CLASS",
  {
    name: z.string().describe("Structure/enum/union name (e.g. 'EPROCESS', 'PEB', 'MMPTE', 'SYSTEM_INFORMATION_CLASS'). Case-insensitive, partial match supported.")
  },
  async ({ name }) => {
    if (!phntIndex) return { content: [{ type: "text", text: "phnt index not loaded." }] };
    const q = name.toLowerCase();
    // Exact match first, then prefix, then contains
    const exact = phntIndex.entries.filter(e => (e.type === "struct" || e.type === "union" || e.type === "enum") && (e.name?.toLowerCase() === q || e.aliases?.some(a => a.toLowerCase() === q)));
    if (exact.length) {
      const text = exact.map(e => `// ${e.file}:${e.startLine} (${e.type})\n${e.body}`).join("\n\n");
      return { content: [{ type: "text", text }] };
    }
    const partial = phntIndex.entries.filter(e => (e.type === "struct" || e.type === "union" || e.type === "enum") && (e.name?.toLowerCase().includes(q) || e.aliases?.some(a => a.toLowerCase().includes(q))));
    if (partial.length > 20) {
      const names = partial.slice(0, 40).map(e => `${e.name} (${e.type}, ${e.file}:${e.startLine})`);
      return { content: [{ type: "text", text: `${partial.length} matches, showing first 40:\n${names.join("\n")}\n\nNarrow your search.` }] };
    }
    if (partial.length) {
      const text = partial.map(e => `// ${e.file}:${e.startLine} (${e.type})\n${e.body}`).join("\n\n");
      return { content: [{ type: "text", text }] };
    }
    return { content: [{ type: "text", text: `No struct/enum/union matching "${name}" found in phnt.` }] };
  }
);

server.tool("nt_function",
  "Look up Windows NT kernel function declarations from phnt headers. Examples: NtQuerySystemInformation, MmCopyVirtualMemory, PsGetProcessPeb, NtAllocateVirtualMemory",
  {
    name: z.string().describe("Function name (partial match supported)")
  },
  async ({ name }) => {
    if (!phntIndex) return { content: [{ type: "text", text: "phnt index not loaded." }] };
    const q = name.toLowerCase();
    const matches = phntIndex.entries.filter(e => e.type === "function" && e.name?.toLowerCase().includes(q));
    if (!matches.length) {
      const results = grepPhnt(q, 10);
      if (results.length) return { content: [{ type: "text", text: results.join("\n\n---\n\n") }] };
      return { content: [{ type: "text", text: `No function matching "${name}" in phnt.` }] };
    }
    if (matches.length > 20) {
      const names = matches.slice(0, 40).map(e => `${e.name} (${e.file}:${e.startLine})`);
      return { content: [{ type: "text", text: `${matches.length} matches:\n${names.join("\n")}` }] };
    }
    const text = matches.map(e => `// ${e.file}:${e.startLine}\n${e.body}`).join("\n\n");
    return { content: [{ type: "text", text }] };
  }
);

server.tool("nt_define",
  "Look up #define constants from phnt headers. Examples: PROCESS_ALL_ACCESS, PAGE_EXECUTE_READWRITE, STATUS_SUCCESS, FILE_READ_DATA",
  {
    name: z.string().describe("Constant name (partial match supported)")
  },
  async ({ name }) => {
    if (!phntIndex) return { content: [{ type: "text", text: "phnt index not loaded." }] };
    const q = name.toLowerCase();
    const exact = phntIndex.entries.filter(e => e.type === "define" && e.name?.toLowerCase() === q);
    if (exact.length) {
      const text = exact.map(e => `// ${e.file}:${e.startLine}\n${e.body}`).join("\n");
      return { content: [{ type: "text", text }] };
    }
    const partial = phntIndex.entries.filter(e => e.type === "define" && e.name?.toLowerCase().includes(q));
    if (partial.length > 50) {
      const names = partial.slice(0, 60).map(e => `${e.name} = ${e.value} (${e.file})`);
      return { content: [{ type: "text", text: `${partial.length} matches, first 60:\n${names.join("\n")}` }] };
    }
    if (partial.length) {
      const text = partial.map(e => `// ${e.file}:${e.startLine}\n${e.body}`).join("\n");
      return { content: [{ type: "text", text }] };
    }
    return { content: [{ type: "text", text: `No #define matching "${name}" in phnt.` }] };
  }
);

server.tool("nt_search",
  "Full-text search across all phnt headers. Use when you don't know the exact name. Searches struct names, enum values, function names, defines, and raw content.",
  {
    query: z.string().describe("Search text (e.g. 'DirectoryTableBase', 'section base address', 'virtual memory')"),
    max_results: z.number().optional().describe("Max results (default 20)")
  },
  async ({ query, max_results }) => {
    if (!phntIndex) return { content: [{ type: "text", text: "phnt index not loaded." }] };
    const q = query.toLowerCase();
    const maxR = max_results || 20;

    // Search entry names and bodies
    const matches = [];
    for (const e of phntIndex.entries) {
      const nameMatch = e.name?.toLowerCase().includes(q);
      const bodyMatch = e.body?.toLowerCase().includes(q);
      const aliasMatch = e.aliases?.some(a => a.toLowerCase().includes(q));
      if (nameMatch || bodyMatch || aliasMatch) {
        matches.push({ ...e, relevance: nameMatch ? 2 : (aliasMatch ? 1.5 : 1) });
      }
    }
    matches.sort((a, b) => b.relevance - a.relevance);

    if (!matches.length) {
      const results = grepPhnt(q, maxR, 1, 5);
      if (results.length) return { content: [{ type: "text", text: `Raw matches:\n\n${results.join("\n\n---\n\n")}` }] };
      return { content: [{ type: "text", text: `No results for "${query}" in phnt.` }] };
    }

    const top = matches.slice(0, maxR);
    const text = top.map(e => {
      const preview = e.body.length > 400 ? e.body.substring(0, 400) + "..." : e.body;
      return `[${e.type}] ${e.name} (${e.file}:${e.startLine})\n${preview}`;
    }).join("\n\n---\n\n");
    return { content: [{ type: "text", text: `${matches.length} results for "${query}":\n\n${text}` }] };
  }
);

// ═══════════════════════════════════════════════════════════════════════════
// SYSCALL TABLES
// ═══════════════════════════════════════════════════════════════════════════

server.tool("syscall_lookup",
  "Look up Windows syscall number by name for a specific build. Searches ntos and win32k tables.",
  {
    name: z.string().describe("Syscall name (e.g. 'NtReadVirtualMemory', 'NtAllocateVirtualMemory'). Partial match supported."),
    build: z.number().optional().describe("Windows build number (e.g. 19041, 22631). Default: 19045 (Win10 22H2). Available: 3790-29560")
  },
  async ({ name, build }) => {
    if (!syscallIndex) return { content: [{ type: "text", text: "Syscall index not loaded." }] };
    const q = name.toLowerCase();
    const targetBuild = build || 19041;

    // Round DOWN to the most recent indexed build <= target. Syscall numbers
    // are stable within a build but new ones get appended over time, so picking
    // an older build that actually exists is correct; picking a newer one
    // could return a number that didn't yet exist on the requested build.
    const builds = syscallIndex.availableBuilds;
    const atOrBefore = builds.filter(b => b <= targetBuild);
    const closest = atOrBefore.length
      ? Math.max(...atOrBefore)
      : Math.min(...builds); // target predates everything indexed; degrade to oldest

    const results = [];
    for (const [key, table] of Object.entries(syscallIndex.tables)) {
      if (table.build !== closest) continue;
      for (const [sysName, num] of Object.entries(table.syscalls)) {
        if (sysName.toLowerCase().includes(q)) {
          results.push({ name: sysName, number: num, type: table.type, build: table.build, version: table.version });
        }
      }
    }

    if (!results.length) return { content: [{ type: "text", text: `No syscall matching "${name}" for build ${closest}.` }] };
    results.sort((a, b) => a.name.localeCompare(b.name));
    const text = results.map(r => `${r.name}\t0x${r.number.toString(16)}\t(${r.number})\t[${r.type}]`).join("\n");
    return { content: [{ type: "text", text: `Syscalls matching "${name}" (build ${closest}, ${results[0].version}):\n\n${text}` }] };
  }
);

server.tool("syscall_diff",
  "Compare a syscall's number across multiple Windows builds to see how it changed.",
  {
    name: z.string().describe("Exact syscall name (e.g. 'NtReadVirtualMemory')"),
    table_type: z.string().optional().describe("'ntos' or 'win32k' (default: ntos)")
  },
  async ({ name, table_type }) => {
    if (!syscallIndex) return { content: [{ type: "text", text: "Syscall index not loaded." }] };
    const type = table_type || "ntos";
    const results = [];
    for (const [key, table] of Object.entries(syscallIndex.tables)) {
      if (table.type !== type) continue;
      const num = table.syscalls[name];
      if (num !== undefined) results.push({ build: table.build, version: table.version, number: num });
    }
    if (!results.length) return { content: [{ type: "text", text: `"${name}" not found in ${type} tables.` }] };
    results.sort((a, b) => a.build - b.build);
    const text = results.map(r => `Build ${r.build} (${r.version}): 0x${r.number.toString(16)} (${r.number})`).join("\n");
    return { content: [{ type: "text", text: `${name} across builds (${type}):\n\n${text}` }] };
  }
);

server.tool("syscall_list_builds",
  "List all available Windows builds in the syscall table database.",
  {},
  async () => {
    if (!syscallIndex) return { content: [{ type: "text", text: "Syscall index not loaded." }] };
    const byVersion = {};
    for (const table of Object.values(syscallIndex.tables)) {
      if (table.type !== "ntos") continue;
      if (!byVersion[table.version]) byVersion[table.version] = [];
      byVersion[table.version].push(table.build);
    }
    const text = Object.entries(byVersion).map(([ver, builds]) =>
      `${ver}: ${[...new Set(builds)].sort((a, b) => a - b).join(", ")}`
    ).join("\n");
    return { content: [{ type: "text", text: `Available builds (ntos):\n\n${text}` }] };
  }
);

// ═══════════════════════════════════════════════════════════════════════════
// PAGING STRUCTURES & CONTROL REGISTERS
// ═══════════════════════════════════════════════════════════════════════════

server.tool("paging",
  "x86-64 paging structure bit layout reference. Look up PTE, PDE, PDE_2MB, PDPE, PDPE_1GB, PML4E, PML5E bit definitions.",
  {
    structure: z.string().optional().describe("Specific structure: PTE, PDE, PDE_2MB, PDPE, PDPE_1GB, PML4E, PML5E. Omit to list all."),
  },
  async ({ structure }) => {
    if (!pagingIndex) return { content: [{ type: "text", text: "Paging index not loaded." }] };

    if (!structure) {
      // List all with linear address breakdown
      let text = "=== x86-64 Paging Structures ===\n\n";
      text += "Linear Address Breakdown (4-level, 4KB pages):\n";
      for (const [k, v] of Object.entries(pagingIndex.linearAddressBreakdown["4-level"]))
        text += `  ${k}: bits ${v}\n`;
      text += "\nAvailable structures: " + Object.keys(pagingIndex.structures).join(", ");
      text += "\n\nUse paging(structure='PTE') etc. for bit layouts.";
      return { content: [{ type: "text", text }] };
    }

    const s = pagingIndex.structures[structure] || pagingIndex.structures[structure.toUpperCase()];
    if (!s) return { content: [{ type: "text", text: `Unknown structure: ${structure}. Available: ${Object.keys(pagingIndex.structures).join(", ")}` }] };

    let text = `=== ${s.name} ===\nVirtual bits: ${s.virtualBits}\n${s.note}\n\nBit layout:\n`;
    for (const b of s.bits) {
      const pos = b.bit !== undefined ? `Bit ${b.bit}` : `Bits ${b.range}`;
      text += `  ${pos.padEnd(14)} ${b.name}${b.desc ? ` — ${b.desc}` : ""}\n`;
    }
    return { content: [{ type: "text", text }] };
  }
);

server.tool("control_register",
  "x86-64 control register bit layout reference. Look up CR0, CR4, EFER bit definitions.",
  {
    register: z.string().describe("Register name: CR0, CR4, EFER")
  },
  async ({ register }) => {
    if (!pagingIndex) return { content: [{ type: "text", text: "Paging index not loaded." }] };
    const r = pagingIndex.controlRegisters[register] || pagingIndex.controlRegisters[register.toUpperCase()];
    if (!r) return { content: [{ type: "text", text: `Unknown register: ${register}. Available: CR0, CR4, EFER` }] };
    let text = `=== ${register.toUpperCase()} ===\n`;
    if (r.msr) text += `MSR: ${r.msr}\n`;
    text += "\nBit layout:\n";
    for (const b of r.bits) {
      text += `  Bit ${String(b.bit).padEnd(4)} ${b.name.padEnd(10)} ${b.desc}\n`;
    }
    return { content: [{ type: "text", text }] };
  }
);

// ═══════════════════════════════════════════════════════════════════════════
// RAW PHNT FILE READ
// ═══════════════════════════════════════════════════════════════════════════

server.tool("nt_read_header",
  "Read raw content from a specific phnt header file. Use when you need to see the full file or a specific line range.",
  {
    file: z.string().describe("Header filename (e.g. 'ntpsapi.h', 'ntmmapi.h', 'ntpebteb.h')"),
    start_line: z.number().optional().describe("Start line (default: 1)"),
    end_line: z.number().optional().describe("End line (default: start+200)")
  },
  async ({ file, start_line, end_line }) => {
    const filePath = join(PHNT_INCLUDE_DIR, file);
    if (!existsSync(filePath)) {
      const available = listPhntHeaders().join(", ");
      return { content: [{ type: "text", text: `File not found: ${file}\nAvailable: ${available}` }] };
    }
    const content = readPhntFile(file);
    const lines = content.split("\n");
    const s = Math.max(0, (start_line || 1) - 1);
    const e = Math.min(lines.length, end_line || s + 200);
    const text = lines.slice(s, e).map((l, i) => `${s + i + 1}: ${l}`).join("\n");
    return { content: [{ type: "text", text: `${file} (lines ${s + 1}-${e} of ${lines.length}):\n\n${text}` }] };
  }
);

// ═══════════════════════════════════════════════════════════════════════════
// ARCHITECTURE QUICK-REFERENCE (MSRs, VMEXIT, CPUID, VMCS fields)
// ═══════════════════════════════════════════════════════════════════════════

function parseHexOrInt(s) {
  if (typeof s === "number") return s;
  const trimmed = String(s).trim();
  if (trimmed.toLowerCase().startsWith("0x")) return parseInt(trimmed, 16);
  if (/^[0-9a-f]+h$/i.test(trimmed)) return parseInt(trimmed.slice(0, -1), 16);
  if (/^[0-9]+$/.test(trimmed)) return parseInt(trimmed, 10);
  return parseInt(trimmed, 16); // last resort
}

server.tool("msr",
  "Look up x86-64 Model-Specific Registers by name (substring) or address (hex/dec). Covers Intel + AMD. Filter by group (vmx, svm, sysenter, sce, efer, apic, mtrr, pat, tsc, perfmon, misc).",
  {
    query: z.string().optional().describe("Name substring (e.g. 'EFER', 'VMX_BASIC') or address (e.g. '0xC0000080', '0x174', '3a')."),
    group: z.string().optional().describe("Restrict to a group: vmx, svm, sysenter, sce, efer, apic, mtrr, pat, tsc, perfmon, misc."),
    vendor: z.string().optional().describe("Filter by vendor: intel, amd, both.")
  },
  async ({ query, group, vendor }) => {
    if (!archIndex) return { content: [{ type: "text", text: "Arch index not loaded." }] };
    let msrs = archIndex.msrs;
    if (group) msrs = msrs.filter(m => m.group === group.toLowerCase());
    if (vendor) {
      const v = vendor.toLowerCase();
      msrs = msrs.filter(m => m.vendor === v || m.vendor === "both" || v === "both");
    }
    if (query) {
      const q = query.toLowerCase();
      const asAddr = parseHexOrInt(query);
      msrs = msrs.filter(m =>
        m.name.toLowerCase().includes(q) ||
        m.desc.toLowerCase().includes(q) ||
        (Number.isFinite(asAddr) && m.address === asAddr)
      );
    }
    if (!msrs.length) return { content: [{ type: "text", text: "No MSRs match." }] };
    const text = msrs.map(m =>
      `0x${m.address.toString(16).toUpperCase().padStart(8, "0")}  ${m.name.padEnd(34)} [${m.vendor}/${m.group}]\n  ${m.desc}`
    ).join("\n\n");
    return { content: [{ type: "text", text: `${msrs.length} MSR(s):\n\n${text}` }] };
  }
);

server.tool("vmexit",
  "Decode a VM-exit reason for AMD SVM (EXITCODE) or Intel VMX (basic exit reason). Search by code or name substring.",
  {
    query: z.string().describe("Numeric code (e.g. '0x400', '48', '72h') or name substring (e.g. 'NPF', 'EPT_VIOLATION', 'CPUID')."),
    arch: z.string().optional().describe("'svm' (AMD), 'vmx' (Intel), or omit for both.")
  },
  async ({ query, arch }) => {
    if (!archIndex) return { content: [{ type: "text", text: "Arch index not loaded." }] };
    const a = (arch || "both").toLowerCase();
    const q = query.toLowerCase();
    const code = parseHexOrInt(query);

    const out = [];
    if (a === "svm" || a === "both") {
      for (const e of archIndex.svm_exitcodes) {
        if ((Number.isFinite(code) && e.code === code) || e.name.toLowerCase().includes(q) || e.desc.toLowerCase().includes(q)) {
          out.push(`[SVM]  EXITCODE 0x${e.code >= 0 ? e.code.toString(16).toUpperCase() : "(" + e.code + ")"}  ${e.name}\n  ${e.desc}`);
        }
      }
    }
    if (a === "vmx" || a === "both") {
      for (const e of archIndex.vmx_exit_reasons) {
        if ((Number.isFinite(code) && e.code === code) || e.name.toLowerCase().includes(q) || e.desc.toLowerCase().includes(q)) {
          out.push(`[VMX]  reason ${e.code} (0x${e.code.toString(16).toUpperCase()})  ${e.name}\n  ${e.desc}`);
        }
      }
    }
    if (!out.length) return { content: [{ type: "text", text: `No exit reason matching "${query}".` }] };
    return { content: [{ type: "text", text: out.join("\n\n") }] };
  }
);

server.tool("cpuid",
  "Look up x86 CPUID leaves. Standard (0x0..), extended (0x80000000..), and hypervisor (0x40000000..). Lists all if no leaf given.",
  {
    leaf: z.string().optional().describe("Leaf number, e.g. '1', '0x80000008', '0x40000000'.")
  },
  async ({ leaf }) => {
    if (!archIndex) return { content: [{ type: "text", text: "Arch index not loaded." }] };
    let leaves = archIndex.cpuid_leaves;
    if (leaf) {
      const target = parseHexOrInt(leaf);
      const targetHex = "0x" + target.toString(16).padStart(8, "0").toUpperCase();
      leaves = leaves.filter(l => parseHexOrInt(l.leaf) === target);
      if (!leaves.length) return { content: [{ type: "text", text: `Leaf ${targetHex} not in curated list. Try 'search' on the manuals.` }] };
    }
    const text = leaves.map(l => `${l.leaf}  ${l.name}\n  ${l.desc}`).join("\n\n");
    return { content: [{ type: "text", text }] };
  }
);

server.tool("vmcs_field",
  "Look up Intel VMCS field encodings. Search by encoding (hex/dec) or name substring; filter by type (control, read-only, guest-state, host-state).",
  {
    query: z.string().optional().describe("Name substring (e.g. 'EPT_POINTER', 'CR0', 'EXIT_REASON') or encoding (e.g. '0x201A', '4402')."),
    type: z.string().optional().describe("Filter: control, read-only, guest-state, host-state.")
  },
  async ({ query, type }) => {
    if (!archIndex) return { content: [{ type: "text", text: "Arch index not loaded." }] };
    let fields = archIndex.vmcs_fields;
    if (type) fields = fields.filter(f => f.type === type.toLowerCase());
    if (query) {
      const q = query.toLowerCase();
      const enc = parseHexOrInt(query);
      fields = fields.filter(f => f.name.toLowerCase().includes(q) || (Number.isFinite(enc) && f.encoding === enc));
    }
    if (!fields.length) return { content: [{ type: "text", text: "No VMCS fields match." }] };
    const text = fields.map(f =>
      `0x${f.encoding.toString(16).toUpperCase().padStart(4, "0")}  ${String(f.width).padEnd(7)}  ${f.type.padEnd(11)}  ${f.name}${f.desc ? "\n  " + f.desc : ""}`
    ).join("\n");
    const header = "encoding  width    type         name\n" + "-".repeat(60);
    return { content: [{ type: "text", text: `${fields.length} VMCS field(s):\n\n${header}\n${text}` }] };
  }
);

// ─── Start ──────────────────────────────────────────────────────────────────

const transport = new StdioServerTransport();
await server.connect(transport);
console.error("winternals-mcp running on stdio");

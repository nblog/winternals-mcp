# winternals-mcp

A Model Context Protocol (MCP) server that gives an LLM fast, in-memory access
to the references you actually need when writing a hypervisor or doing low-level
Windows work:

- **AMD APM Vol 2 / Vol 3, Intel SDM, VMCS layout** — full-text search over the PDFs
- **phnt** (Process Hacker NT) — every Windows kernel struct, enum, function
  declaration, and `#define`
- **Per-build Windows syscall tables** — NT 6 → Windows 11 (build 3790 → 29560)
- **x86-64 paging** — PTE/PDE/PDPE/PML4E/PML5E bit layouts, CR0/CR4/EFER
- **Architecture quick-reference** — MSR registry (Intel + AMD), SVM EXITCODEs,
  VMX exit reasons, CPUID leaves, VMCS field encodings
- **Curated topic shortcuts** — `vmcb`, `npt`, `ept`, `vmlaunch`, `vmmcall`, …

Everything is pre-baked into JSON indexes at build time and served from RAM,
so even fuzzy queries return in single-digit ms.

## Install

```bash
git clone --recurse-submodules https://github.com/whosstyler/winternals-mcp.git
cd winternals-mcp
npm install
```

### Drop the PDFs in `./manuals/`

The AMD/Intel manuals are **not** in this repo (Intel/AMD copyrights forbid
redistribution, and they're ~80 MB combined). After cloning, create a
`manuals/` folder and drop the PDFs in:

```
winternals-mcp/
├── manuals/                                  # gitignored
│   ├── 24593.pdf                             # AMD APM Vol 2: System Programming
│   ├── 24594.pdf                             # AMD APM Vol 3: General-Purpose & System Instructions
│   ├── 325462-sdm-vol-1-2abcd-3abcd.pdf      # Intel SDM combined
│   └── VMCS-Layout.pdf                       # optional
├── phnt/                                     # submodule
└── syscall-tables/                           # submodule
```

Filenames matter — `build-index.js` keys off them. If you keep your PDFs
somewhere else, point the builder at them with the env var:

```bash
MCP_MANUALS_DIR=/some/path/to/pdfs npm run build:manuals
```

The phnt headers and syscall tables come in as git submodules under `phnt/`
and `syscall-tables/`. If you cloned without `--recurse-submodules`, run
`git submodule update --init`.

### Where to get the PDFs

- AMD APM: <https://www.amd.com/en/support/tech-docs> (search for `24593` and `24594`)
- Intel SDM: <https://www.intel.com/content/www/us/en/developer/articles/technical/intel-sdm.html>
  (the combined volume, currently `325462`)
- VMCS-Layout: any extracted Appendix B from Intel SDM Vol 3D works (optional)

## Build the indexes

```bash
npm run build
```

This runs all five builders in sequence:

| Script             | Output               | Approx size |
|--------------------|----------------------|-------------|
| `build:manuals`    | `index.json`         | ~15 MB      |
| `build:phnt`       | `phnt-index.json`    | ~3 MB       |
| `build:syscalls`   | `syscall-index.json` | ~3 MB       |
| `build:paging`     | `paging-index.json`  | ~20 KB      |
| `build:arch`       | `arch-index.json`    | ~30 KB      |

You can also build any one individually (`npm run build:phnt`, etc.). The five
JSON files are gitignored — rebuild after pulling new submodule data or new
PDFs.

**Memory footprint:** ~50 MB resident after parse. All indexes stay in memory
for the lifetime of the server.

## Run

```bash
npm start
```

The server speaks MCP over stdio, so you wire it into your client config rather
than running it directly. For Cursor or Claude Desktop, add to the MCP config:

```json
{
  "mcpServers": {
    "winternals": {
      "command": "node",
      "args": ["D:/path/to/winternals-mcp/server.js"]
    }
  }
}
```

## Tool catalog

### CPU manuals (`index.json`)

| Tool             | Purpose |
|------------------|---------|
| `list_manuals`   | Enumerate indexed PDFs |
| `search`         | AND-search across all manuals (or one); ranks by per-term hit count, returns ±150-char snippets centered on the best co-occurrence window |
| `read_page`      | Full text of a page range (cap 20 pages) |
| `list_sections`  | Section-header listing per manual, optionally filtered |
| `lookup_topic`   | Curated topic → search query for SVM (AMD) and VMX (Intel) — `vmcb`, `npt`, `ept`, `vmlaunch`, `vmcall`, `apicv`, `posted_interrupt`, … |

### Windows kernel headers (`phnt-index.json`)

| Tool             | Purpose |
|------------------|---------|
| `nt_struct`      | Look up structs/unions/enums (handles `} *PFOO, FOO;` aliases) |
| `nt_function`    | Look up `Nt*`/`Zw*`/`Rtl*`/`Mm*`/`Io*`/`Ke*`/`Ex*`/etc. declarations; falls back to raw grep over `phnt/*.h` if not in the parsed index |
| `nt_define`      | Look up `#define` constants |
| `nt_search`      | Full-text search across all phnt entries with relevance ranking; raw-grep fallback |
| `nt_read_header` | Read a line range from any `phnt/*.h` |

### Syscall tables (`syscall-index.json`)

| Tool                 | Purpose |
|----------------------|---------|
| `syscall_lookup`     | Name (substring) → number for a given build (rounds **down** to the most recent indexed build ≤ target) |
| `syscall_diff`       | Track a syscall's number across every indexed build |
| `syscall_list_builds`| Browse what's indexed |

### Paging & control registers (`paging-index.json`)

| Tool               | Purpose |
|--------------------|---------|
| `paging`           | Bit layouts for PTE / PDE / PDE_2MB / PDPE / PDPE_1GB / PML4E / PML5E |
| `control_register` | Bit layouts for CR0, CR4, EFER |

### Architecture quick-reference (`arch-index.json`)

| Tool         | Purpose |
|--------------|---------|
| `msr`        | MSR registry. Search by name, address (`0xC0000080`), group (`vmx`, `svm`, `sysenter`, `sce`, `efer`, `apic`, `mtrr`, `pat`, `tsc`, `perfmon`, `misc`), or vendor |
| `vmexit`     | Decode SVM EXITCODE or VMX basic exit reason — by code or name |
| `cpuid`      | Common CPUID leaves: standard, extended (`0x80000000+`), hypervisor (`0x40000000+`) including SVM features (`0x8000000A`) and SEV/SME (`0x8000001F`) |
| `vmcs_field` | Intel VMCS field encodings, filterable by access type (control / read-only / guest-state / host-state) |

## Example queries an LLM can drive

- "What's the VMCB clean-bits layout for ASID?" → `lookup_topic({topic: "cleanbits"})` then `read_page`
- "Decode SVM EXITCODE 0x400." → `vmexit({query: "0x400", arch: "svm"})` → `VMEXIT_NPF`
- "Show me `EPROCESS` definition." → `nt_struct({name: "EPROCESS"})`
- "What's `NtReadVirtualMemory`'s syscall number on 19045?" → `syscall_lookup({name: "NtReadVirtualMemory", build: 19045})`
- "How did `NtCreateSection` move across builds?" → `syscall_diff({name: "NtCreateSection"})`
- "What does CR4.LA57 mean?" → `control_register({register: "CR4"})`
- "What's `IA32_VMX_EPT_VPID_CAP`?" → `msr({query: "EPT_VPID_CAP"})`
- "Which VMCS field is encoding `0x201A`?" → `vmcs_field({query: "0x201A"})` → `EPT_POINTER`

## Extending the architecture data

`build-arch-ref.js` is hand-curated. To add an MSR, exit code, CPUID leaf,
or VMCS field, edit the corresponding array and re-run `npm run build:arch`.
PRs welcome — keep entries terse and source them from the AMD APM or Intel SDM.

## License

MIT for the server code in this repo. Bundled submodules (`phnt`,
`syscall-tables`) and the AMD/Intel PDFs are governed by their own licenses.

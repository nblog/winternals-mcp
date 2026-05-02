/**
 * Build x86-64 paging structure reference data.
 * Hardcoded from AMD APM Vol 2 and Intel SDM — these don't change.
 * Run: node build-paging-ref.js
 */
import { writeFileSync } from "fs";
import { join } from "path";

const INDEX_PATH = join(import.meta.dirname, "paging-index.json");

const pagingRef = {
  buildTime: new Date().toISOString(),
  modes: {
    "4-level": {
      name: "4-Level Paging (Long Mode, CR4.LA57=0)",
      linearBits: "48-bit virtual → 52-bit physical",
      cr3: {
        bits: [
          { range: "63:52", name: "Reserved/MBZ" },
          { range: "51:12", name: "PML4 Table Physical Address (bits 51:12)" },
          { range: "11:5", name: "Reserved" },
          { range: "4", name: "PCD — Page-level Cache Disable" },
          { range: "3", name: "PWT — Page-level Write-Through" },
          { range: "2:0", name: "Reserved" }
        ]
      },
      levels: ["PML4E", "PDPE", "PDE", "PTE"]
    },
    "5-level": {
      name: "5-Level Paging (Long Mode, CR4.LA57=1)",
      linearBits: "57-bit virtual → 52-bit physical",
      cr3: {
        bits: [
          { range: "63:52", name: "Reserved/MBZ" },
          { range: "51:12", name: "PML5 Table Physical Address (bits 51:12)" },
          { range: "11:5", name: "Reserved" },
          { range: "4", name: "PCD" },
          { range: "3", name: "PWT" },
          { range: "2:0", name: "Reserved" }
        ]
      },
      levels: ["PML5E", "PML4E", "PDPE", "PDE", "PTE"]
    }
  },
  structures: {
    PML5E: {
      name: "Page Map Level 5 Entry",
      virtualBits: "56:48",
      note: "Only in 5-level paging (LA57)",
      bits: [
        { bit: 63, name: "NX", desc: "No Execute (if EFER.NXE=1)" },
        { range: "62:52", name: "Available / MBZ" },
        { range: "51:12", name: "PML4 Table Physical Address" },
        { range: "11:9", name: "AVL — Available to software" },
        { range: "8:7", name: "MBZ" },
        { bit: 6, name: "Ignored" },
        { bit: 5, name: "A", desc: "Accessed" },
        { bit: 4, name: "PCD", desc: "Page-level Cache Disable" },
        { bit: 3, name: "PWT", desc: "Page-level Write-Through" },
        { bit: 2, name: "U/S", desc: "User/Supervisor" },
        { bit: 1, name: "R/W", desc: "Read/Write" },
        { bit: 0, name: "P", desc: "Present" }
      ]
    },
    PML4E: {
      name: "Page Map Level 4 Entry",
      virtualBits: "47:39",
      note: "512 entries per table, each covers 512GB",
      bits: [
        { bit: 63, name: "NX", desc: "No Execute (if EFER.NXE=1)" },
        { range: "62:52", name: "Available / MBZ" },
        { range: "51:12", name: "Page Directory Pointer Table Physical Address" },
        { range: "11:9", name: "AVL — Available to software" },
        { range: "8:7", name: "MBZ" },
        { bit: 6, name: "Ignored" },
        { bit: 5, name: "A", desc: "Accessed" },
        { bit: 4, name: "PCD", desc: "Page-level Cache Disable" },
        { bit: 3, name: "PWT", desc: "Page-level Write-Through" },
        { bit: 2, name: "U/S", desc: "User/Supervisor" },
        { bit: 1, name: "R/W", desc: "Read/Write" },
        { bit: 0, name: "P", desc: "Present" }
      ]
    },
    PDPE_1GB: {
      name: "Page Directory Pointer Entry (1GB Large Page)",
      virtualBits: "38:30",
      note: "When PS=1. Maps 1GB directly. 512 entries, each covers 1GB.",
      bits: [
        { bit: 63, name: "NX", desc: "No Execute (if EFER.NXE=1)" },
        { range: "62:59", name: "Available" },
        { range: "58:52", name: "Available / MBZ" },
        { range: "51:30", name: "Physical Page Base Address (1GB aligned)" },
        { range: "29:13", name: "Reserved/MBZ" },
        { bit: 12, name: "PAT", desc: "Page Attribute Table" },
        { range: "11:9", name: "AVL — Available to software" },
        { bit: 8, name: "G", desc: "Global" },
        { bit: 7, name: "PS=1", desc: "Page Size (must be 1 for 1GB page)" },
        { bit: 6, name: "D", desc: "Dirty" },
        { bit: 5, name: "A", desc: "Accessed" },
        { bit: 4, name: "PCD", desc: "Page-level Cache Disable" },
        { bit: 3, name: "PWT", desc: "Page-level Write-Through" },
        { bit: 2, name: "U/S", desc: "User/Supervisor" },
        { bit: 1, name: "R/W", desc: "Read/Write" },
        { bit: 0, name: "P", desc: "Present" }
      ]
    },
    PDPE: {
      name: "Page Directory Pointer Entry (points to PD)",
      virtualBits: "38:30",
      note: "When PS=0. 512 entries, each covers 1GB.",
      bits: [
        { bit: 63, name: "NX", desc: "No Execute (if EFER.NXE=1)" },
        { range: "62:52", name: "Available / MBZ" },
        { range: "51:12", name: "Page Directory Table Physical Address" },
        { range: "11:9", name: "AVL — Available to software" },
        { range: "8:7", name: "MBZ" },
        { bit: 6, name: "Ignored" },
        { bit: 5, name: "A", desc: "Accessed" },
        { bit: 4, name: "PCD", desc: "Page-level Cache Disable" },
        { bit: 3, name: "PWT", desc: "Page-level Write-Through" },
        { bit: 2, name: "U/S", desc: "User/Supervisor" },
        { bit: 1, name: "R/W", desc: "Read/Write" },
        { bit: 0, name: "P", desc: "Present" }
      ]
    },
    PDE_2MB: {
      name: "Page Directory Entry (2MB Large Page)",
      virtualBits: "29:21",
      note: "When PS=1. Maps 2MB directly. 512 entries, each covers 2MB.",
      bits: [
        { bit: 63, name: "NX", desc: "No Execute (if EFER.NXE=1)" },
        { range: "62:59", name: "Available" },
        { range: "58:52", name: "Available / MBZ" },
        { range: "51:21", name: "Physical Page Base Address (2MB aligned)" },
        { range: "20:13", name: "Reserved/MBZ" },
        { bit: 12, name: "PAT", desc: "Page Attribute Table" },
        { range: "11:9", name: "AVL — Available to software" },
        { bit: 8, name: "G", desc: "Global" },
        { bit: 7, name: "PS=1", desc: "Page Size (must be 1 for 2MB page)" },
        { bit: 6, name: "D", desc: "Dirty" },
        { bit: 5, name: "A", desc: "Accessed" },
        { bit: 4, name: "PCD", desc: "Page-level Cache Disable" },
        { bit: 3, name: "PWT", desc: "Page-level Write-Through" },
        { bit: 2, name: "U/S", desc: "User/Supervisor" },
        { bit: 1, name: "R/W", desc: "Read/Write" },
        { bit: 0, name: "P", desc: "Present" }
      ]
    },
    PDE: {
      name: "Page Directory Entry (points to PT)",
      virtualBits: "29:21",
      note: "When PS=0. 512 entries, each covers 2MB.",
      bits: [
        { bit: 63, name: "NX", desc: "No Execute (if EFER.NXE=1)" },
        { range: "62:52", name: "Available / MBZ" },
        { range: "51:12", name: "Page Table Physical Address" },
        { range: "11:9", name: "AVL — Available to software" },
        { range: "8:7", name: "MBZ" },
        { bit: 6, name: "Ignored" },
        { bit: 5, name: "A", desc: "Accessed" },
        { bit: 4, name: "PCD", desc: "Page-level Cache Disable" },
        { bit: 3, name: "PWT", desc: "Page-level Write-Through" },
        { bit: 2, name: "U/S", desc: "User/Supervisor" },
        { bit: 1, name: "R/W", desc: "Read/Write" },
        { bit: 0, name: "P", desc: "Present" }
      ]
    },
    PTE: {
      name: "Page Table Entry (4KB Page)",
      virtualBits: "20:12",
      note: "512 entries, each covers 4KB.",
      bits: [
        { bit: 63, name: "NX", desc: "No Execute (if EFER.NXE=1)" },
        { range: "62:59", name: "Available (software use)" },
        { range: "58:52", name: "Available / MBZ" },
        { range: "51:12", name: "Physical Page Base Address (4KB aligned)" },
        { range: "11:9", name: "AVL — Available to software" },
        { bit: 8, name: "G", desc: "Global" },
        { bit: 7, name: "PAT", desc: "Page Attribute Table" },
        { bit: 6, name: "D", desc: "Dirty" },
        { bit: 5, name: "A", desc: "Accessed" },
        { bit: 4, name: "PCD", desc: "Page-level Cache Disable" },
        { bit: 3, name: "PWT", desc: "Page-level Write-Through" },
        { bit: 2, name: "U/S", desc: "User/Supervisor" },
        { bit: 1, name: "R/W", desc: "Read/Write" },
        { bit: 0, name: "P", desc: "Present" }
      ]
    }
  },
  controlRegisters: {
    CR0: {
      bits: [
        { bit: 31, name: "PG", desc: "Paging Enable" },
        { bit: 30, name: "CD", desc: "Cache Disable" },
        { bit: 29, name: "NW", desc: "Not Write-through" },
        { bit: 18, name: "AM", desc: "Alignment Mask" },
        { bit: 16, name: "WP", desc: "Write Protect" },
        { bit: 5, name: "NE", desc: "Numeric Error" },
        { bit: 4, name: "ET", desc: "Extension Type" },
        { bit: 3, name: "TS", desc: "Task Switched" },
        { bit: 2, name: "EM", desc: "Emulation" },
        { bit: 1, name: "MP", desc: "Monitor Coprocessor" },
        { bit: 0, name: "PE", desc: "Protection Enable" }
      ]
    },
    CR4: {
      bits: [
        { bit: 24, name: "PKS", desc: "Protection Keys for Supervisor" },
        { bit: 23, name: "CET", desc: "Control-flow Enforcement Technology" },
        { bit: 22, name: "PKE", desc: "Protection Keys Enable" },
        { bit: 21, name: "SMAP", desc: "Supervisor Mode Access Prevention" },
        { bit: 20, name: "SMEP", desc: "Supervisor Mode Execution Prevention" },
        { bit: 18, name: "OSXSAVE", desc: "XSAVE and Processor Extended States Enable" },
        { bit: 17, name: "PCIDE", desc: "PCID Enable" },
        { bit: 16, name: "FSGSBASE", desc: "FSGSBASE Enable" },
        { bit: 14, name: "SMXE", desc: "SMX Enable" },
        { bit: 13, name: "VMXE", desc: "VMX Enable" },
        { bit: 12, name: "LA57", desc: "57-bit Linear Addresses (5-level paging)" },
        { bit: 10, name: "OSXMMEXCPT", desc: "OS Support for Unmasked SIMD FP Exceptions" },
        { bit: 9, name: "OSFXSR", desc: "OS Support for FXSAVE/FXRSTOR" },
        { bit: 8, name: "PCE", desc: "Performance-Monitoring Counter Enable" },
        { bit: 7, name: "PGE", desc: "Page Global Enable" },
        { bit: 6, name: "MCE", desc: "Machine-Check Enable" },
        { bit: 5, name: "PAE", desc: "Physical Address Extension" },
        { bit: 4, name: "PSE", desc: "Page Size Extensions" },
        { bit: 3, name: "DE", desc: "Debugging Extensions" },
        { bit: 2, name: "TSD", desc: "Time Stamp Disable" },
        { bit: 1, name: "PVI", desc: "Protected-Mode Virtual Interrupts" },
        { bit: 0, name: "VME", desc: "Virtual-8086 Mode Extensions" }
      ]
    },
    EFER: {
      msr: "0xC0000080",
      bits: [
        { bit: 15, name: "TCE", desc: "Translation Cache Extension" },
        { bit: 14, name: "FFXSR", desc: "Fast FXSAVE/FXRSTOR" },
        { bit: 13, name: "LMSLE", desc: "Long Mode Segment Limit Enable" },
        { bit: 12, name: "SVME", desc: "Secure Virtual Machine Enable" },
        { bit: 11, name: "NXE", desc: "No-Execute Enable" },
        { bit: 10, name: "LMA", desc: "Long Mode Active" },
        { bit: 8, name: "LME", desc: "Long Mode Enable" },
        { bit: 0, name: "SCE", desc: "System Call Extensions" }
      ]
    }
  },
  linearAddressBreakdown: {
    "4-level": {
      "PML4E index": "47:39 (9 bits)",
      "PDPE index": "38:30 (9 bits)",
      "PDE index": "29:21 (9 bits)",
      "PTE index": "20:12 (9 bits)",
      "Page offset": "11:0 (12 bits, 4KB)"
    },
    "4-level-2MB": {
      "PML4E index": "47:39 (9 bits)",
      "PDPE index": "38:30 (9 bits)",
      "PDE index": "29:21 (9 bits)",
      "Page offset": "20:0 (21 bits, 2MB)"
    },
    "4-level-1GB": {
      "PML4E index": "47:39 (9 bits)",
      "PDPE index": "38:30 (9 bits)",
      "Page offset": "29:0 (30 bits, 1GB)"
    }
  }
};

writeFileSync(INDEX_PATH, JSON.stringify(pagingRef, null, 2));
console.log(`Paging reference written to ${INDEX_PATH}`);

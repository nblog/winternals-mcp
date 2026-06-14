/**
 * Index phnt (Process Hacker NT) headers for searchable Windows kernel structures and APIs.
 * Extracts: structs, enums, typedefs, function declarations, #defines
 * Run: node build-phnt-index.js
 */
import { readFileSync, writeFileSync, readdirSync } from "fs";
import { join, basename } from "path";

const PHNT_INCLUDE_DIR = join(import.meta.dirname, "systeminformer", "phnt", "include");
const INDEX_PATH = join(import.meta.dirname, "phnt-index.json");

function parseHeader(filePath) {
  const name = basename(filePath);
  const content = readFileSync(filePath, "utf-8");
  const lines = content.split("\n");
  const entries = [];

  let currentBlock = null;
  let braceDepth = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trimStart();

    // Detect struct/union/enum start
    const structMatch = trimmed.match(/^typedef\s+(struct|union|enum)\s+(?:_(\w+))?/);
    if (structMatch && !currentBlock) {
      // Skip forward typedefs like `typedef struct _FOO FOO;` (no opening
      // brace on this line and no continuation that introduces one before
      // the trailing `;`). Otherwise we'd swallow the next real block.
      const hasOpenBrace = line.includes("{");
      if (!hasOpenBrace) {
        // Look ahead a few lines for an opening brace; if we hit `;` first
        // without `{`, it's a forward declaration — skip it.
        let opens = false, terminates = false;
        for (let j = i; j < Math.min(lines.length, i + 5); j++) {
          if (lines[j].includes("{")) { opens = true; break; }
          if (lines[j].includes(";")) { terminates = true; break; }
        }
        if (terminates && !opens) continue;
      }

      currentBlock = {
        type: structMatch[1],
        name: structMatch[2] || "",
        startLine: i + 1,
        lines: [line]
      };
      braceDepth = (line.match(/{/g) || []).length - (line.match(/}/g) || []).length;
      if (braceDepth <= 0 && line.includes("}")) {
        // Single-line typedef
        const endMatch = line.match(/}\s*(\w+)/);
        if (endMatch) currentBlock.name = currentBlock.name || endMatch[1];
        entries.push({
          type: currentBlock.type,
          name: currentBlock.name,
          file: name,
          startLine: currentBlock.startLine,
          endLine: i + 1,
          body: currentBlock.lines.join("\n")
        });
        currentBlock = null;
      }
      continue;
    }

    if (currentBlock) {
      currentBlock.lines.push(line);
      braceDepth += (line.match(/{/g) || []).length;
      braceDepth -= (line.match(/}/g) || []).length;

      if (braceDepth <= 0 && line.includes("}")) {
        const endMatch = line.match(/}\s*\*?\s*(\w+)/);
        if (endMatch) currentBlock.name = currentBlock.name || endMatch[1];
        // Also capture pointer typedefs like } *PFOO, FOO;
        const multiNames = line.match(/}\s*(.+);/);
        let aliases = [];
        if (multiNames) {
          aliases = multiNames[1].split(",").map(s => s.trim().replace(/^\*+/, "")).filter(Boolean);
        }
        entries.push({
          type: currentBlock.type,
          name: currentBlock.name,
          aliases,
          file: name,
          startLine: currentBlock.startLine,
          endLine: i + 1,
          body: currentBlock.lines.join("\n")
        });
        currentBlock = null;
        braceDepth = 0;
      }
      continue;
    }

    // Function declarations.
    //
    // phnt typically formats these as a four-line preamble:
    //   NTSYSCALLAPI
    //   NTSTATUS
    //   NTAPI
    //   NtFooBar(
    // ...so we also match a *standalone* prefix line (no return type on it).
    // Other variants pack the prefix and return type on one line, which the
    // legacy single-line pattern handles.
    const standalonePrefix = /^(?:NTSYSCALLAPI|NTSYSAPI|NTKERNELAPI|NTHALAPI)\s*$/;
    const inlinePrefix = /^(?:NTSYSCALLAPI|NTSYSAPI|NTKERNELAPI|NTHALAPI|FORCEINLINE|DECLSPEC_NORETURN\s+NTSYSAPI)\s+\w+/;
    const funcMatch = standalonePrefix.test(trimmed) || inlinePrefix.test(trimmed);
    if (funcMatch) {
      // Grab until we see the closing );
      const funcLines = [line];
      let j = i + 1;
      while (j < lines.length && !funcLines.join("\n").includes(");") && j - i < 200) {
        funcLines.push(lines[j]);
        j++;
      }
      const funcBody = funcLines.join("\n");

      // Anchor the name match to the function declarator, not parameter
      // text. Pattern: optional NTAPI/__stdcall/etc. immediately before
      // `Name(`. This avoids grabbing identifiers that happen to match the
      // NT/Zw/etc. prefix from inside parameter declarations.
      let funcName = null;
      const declMatch = funcBody.match(/(?:NTAPI|__stdcall|__cdecl|WINAPI)\s+(\w+)\s*\(/);
      if (declMatch) {
        funcName = declMatch[1];
      } else {
        // Fallback: first `Name(` whose Name uses a kernel prefix.
        const callMatch = funcBody.match(/\b((?:Nt|Zw|Rtl|Ldr|Dbg|Etw|Tp|Ps|Mm|Io|Ke|Ex|Se|Ob|Cm|Hal|Wmi)\w+)\s*\(/);
        if (callMatch) funcName = callMatch[1];
      }
      if (funcName) {
        entries.push({
          type: "function",
          name: funcName,
          file: name,
          startLine: i + 1,
          endLine: j,
          body: funcBody
        });
      }
      continue;
    }

    // #define constants
    const knownPrefixes = /^#define\s+((?:NT_|STATUS_|FILE_|PROCESS_|THREAD_|SE_|OBJ_|MEM_|PAGE_|SECTION_|TOKEN_|SYSTEM_|IMAGE_|IO_|REG_|KEY_|EVENT_|SEMAPHORE_|TIMER_|MUTANT_|PORT_|PROFILE_|JOB_|DEBUG_|WORKER_|KTHREAD_|PF_|CR0_|CR3_|CR4_|DR[0-7]_|EFER_|MSR_|CPUID_|VM_|VMCB_|SVM_|MMPTE_|PTE_|PDE_|PDPTE_|PML4E_)\w+)\s+(.+)/;
    const defineMatch = trimmed.match(knownPrefixes);
    if (defineMatch) {
      entries.push({
        type: "define",
        name: defineMatch[1],
        value: defineMatch[2].replace(/\/\/.*$/, "").trim(),
        file: name,
        startLine: i + 1,
        endLine: i + 1,
        body: line
      });
      continue;
    }

    // Broader #define for anything useful
    const defMatch2 = trimmed.match(/^#define\s+(\w{4,})\s+(.+)/);
    if (defMatch2 && !defMatch2[1].startsWith("_") && !defMatch2[1].match(/^(PHNT|if|else|endif|include|pragma)/i)) {
      entries.push({
        type: "define",
        name: defMatch2[1],
        value: defMatch2[2].replace(/\/\/.*$/, "").trim(),
        file: name,
        startLine: i + 1,
        endLine: i + 1,
        body: line
      });
    }
  }

  return entries;
}

function main() {
  const files = readdirSync(PHNT_INCLUDE_DIR).filter(f => f.endsWith(".h")).sort();
  console.log(`Parsing ${files.length} phnt headers...`);

  const index = {
    buildTime: new Date().toISOString(),
    files: [],
    entries: []
  };

  for (const file of files) {
    const filePath = join(PHNT_INCLUDE_DIR, file);
    const entries = parseHeader(filePath);
    console.log(`  ${file}: ${entries.length} entries`);
    index.files.push(file);
    index.entries.push(...entries);
  }

  // Build quick-lookup maps
  const structs = index.entries.filter(e => e.type === "struct" || e.type === "union");
  const enums = index.entries.filter(e => e.type === "enum");
  const functions = index.entries.filter(e => e.type === "function");
  const defines = index.entries.filter(e => e.type === "define");

  console.log(`\nTotal: ${index.entries.length} entries`);
  console.log(`  Structs/unions: ${structs.length}`);
  console.log(`  Enums: ${enums.length}`);
  console.log(`  Functions: ${functions.length}`);
  console.log(`  Defines: ${defines.length}`);

  writeFileSync(INDEX_PATH, JSON.stringify(index));
  const sizeMB = (Buffer.byteLength(JSON.stringify(index)) / 1024 / 1024).toFixed(1);
  console.log(`\nIndex written to ${INDEX_PATH} (${sizeMB} MB)`);
}

main();

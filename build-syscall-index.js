/**
 * Index Windows syscall tables for per-build lookup.
 * Run: node build-syscall-index.js
 */
import { readFileSync, writeFileSync, readdirSync } from "fs";
import { join, basename, dirname } from "path";

const TABLES_DIR = join(import.meta.dirname, "syscall-tables", "data", "Composition", "X86_64");
const INDEX_PATH = join(import.meta.dirname, "syscall-index.json");

function parseSyscallFile(filePath) {
  const content = readFileSync(filePath, "utf-8");
  const entries = {};
  for (const line of content.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith("//")) continue;
    const parts = trimmed.split("\t");
    if (parts.length >= 2) {
      entries[parts[0]] = parseInt(parts[1], 10);
    }
  }
  return entries;
}

function main() {
  const index = {
    buildTime: new Date().toISOString(),
    tables: {}
  };

  // Walk NT6, NT10, W11
  for (const verDir of readdirSync(TABLES_DIR)) {
    const verPath = join(TABLES_DIR, verDir);
    for (const tableType of ["ntos", "win32k"]) {
      const tablePath = join(verPath, tableType);
      let files;
      try {
        files = readdirSync(tablePath).filter(f => f.endsWith(".txt"));
      } catch { continue; }

      for (const file of files) {
        const build = basename(file, ".txt");
        const entries = parseSyscallFile(join(tablePath, file));
        const key = `${tableType}_${build}`;
        index.tables[key] = {
          version: verDir,
          type: tableType,
          build: parseInt(build, 10),
          count: Object.keys(entries).length,
          syscalls: entries
        };
        console.log(`  ${key}: ${Object.keys(entries).length} syscalls`);
      }
    }
  }

  // Build a "all builds" list for quick reference
  const builds = [...new Set(Object.values(index.tables).map(t => t.build))].sort((a, b) => a - b);
  index.availableBuilds = builds;
  index.availableTypes = ["ntos", "win32k"];

  writeFileSync(INDEX_PATH, JSON.stringify(index));
  const sizeMB = (Buffer.byteLength(JSON.stringify(index)) / 1024 / 1024).toFixed(1);
  console.log(`\nIndex written to ${INDEX_PATH} (${sizeMB} MB)`);
  console.log(`Builds: ${builds.join(", ")}`);
}

main();

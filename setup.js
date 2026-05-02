/**
 * winternals-mcp setup
 *
 * Usage:
 *   node setup.js                  Download PDFs, build all indexes
 *   node setup.js --no-build       Just download the PDFs, skip build
 *   node setup.js --install-cursor Also register the server in Cursor's MCP config
 *   node setup.js --install-claude Also register the server in Claude Desktop's config
 *   node setup.js --install        Both client installs
 *   node setup.js --print-config   Just print the MCP config snippet
 *
 * Manual sources: ayoubfaouzi/cpu-internals on GitHub. Intel SDM and AMD APM
 * are freely distributed reference manuals; this script downloads them on
 * demand so we don't have to ship ~80 MB of PDFs in the repo.
 */
import { existsSync, mkdirSync, statSync, createWriteStream, readFileSync, writeFileSync, copyFileSync } from "fs";
import { join, dirname, resolve } from "path";
import { homedir, platform } from "os";
import { request } from "https";
import { URL } from "url";
import { spawnSync } from "child_process";

const DIR = import.meta.dirname;
const MANUALS_DIR = join(DIR, "manuals");

const RAW = "https://raw.githubusercontent.com/ayoubfaouzi/cpu-internals/main";
const PDFS = [
  { url: `${RAW}/manuals/24593.pdf`,                          name: "24593.pdf",                          desc: "AMD APM Vol 2: System Programming",                  approxMB: 4   },
  { url: `${RAW}/manuals/24594.pdf`,                          name: "24594.pdf",                          desc: "AMD APM Vol 3: General-Purpose & System Instructions", approxMB: 6  },
  { url: `${RAW}/manuals/325462-sdm-vol-1-2abcd-3abcd.pdf`,   name: "325462-sdm-vol-1-2abcd-3abcd.pdf",   desc: "Intel SDM (combined)",                               approxMB: 26  },
  { url: `${RAW}/VMCS-Layout.pdf`,                            name: "VMCS-Layout.pdf",                    desc: "VMCS field layout reference (optional)",             approxMB: 0.3 },
];

// ─── Helpers ────────────────────────────────────────────────────────────────

const args = new Set(process.argv.slice(2));
const flags = {
  noBuild:        args.has("--no-build"),
  installCursor:  args.has("--install-cursor") || args.has("--install"),
  installClaude:  args.has("--install-claude") || args.has("--install"),
  printConfig:    args.has("--print-config"),
  force:          args.has("--force"),
};

function fmt(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function get(url, { redirects = 5 } = {}) {
  return new Promise((resolveP, rejectP) => {
    const u = new URL(url);
    const req = request({
      hostname: u.hostname,
      path: u.pathname + u.search,
      method: "GET",
      headers: { "User-Agent": "winternals-mcp-setup" },
    }, res => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode)) {
        if (redirects <= 0) return rejectP(new Error("too many redirects"));
        res.resume();
        return resolveP(get(new URL(res.headers.location, url).toString(), { redirects: redirects - 1 }));
      }
      if (res.statusCode !== 200) {
        res.resume();
        return rejectP(new Error(`HTTP ${res.statusCode} for ${url}`));
      }
      resolveP(res);
    });
    req.on("error", rejectP);
    req.end();
  });
}

async function download(pdf) {
  const dest = join(MANUALS_DIR, pdf.name);
  if (existsSync(dest) && !flags.force) {
    const sz = statSync(dest).size;
    if (sz > 100_000) { // sanity threshold; reject obviously-truncated files
      console.log(`  [skip] ${pdf.name} already present (${fmt(sz)})`);
      return;
    }
    console.log(`  [retry] ${pdf.name} looks truncated (${fmt(sz)}), redownloading`);
  }
  process.stdout.write(`  [get]  ${pdf.name} (~${pdf.approxMB} MB) ${pdf.desc} ... `);
  const res = await get(pdf.url);
  const total = parseInt(res.headers["content-length"] || "0", 10);
  await new Promise((resolveP, rejectP) => {
    let written = 0, lastTick = Date.now();
    const out = createWriteStream(dest);
    res.on("data", chunk => {
      written += chunk.length;
      const now = Date.now();
      if (now - lastTick > 500 && total) {
        const pct = ((written / total) * 100).toFixed(0);
        process.stdout.write(`${pct}% `);
        lastTick = now;
      }
    });
    res.pipe(out);
    out.on("finish", () => { out.close(resolveP); });
    out.on("error", rejectP);
    res.on("error", rejectP);
  });
  console.log(`done (${fmt(statSync(dest).size)})`);
}

// ─── MCP client config installation ─────────────────────────────────────────

function getServerEntry() {
  return {
    command: "node",
    args: [join(DIR, "server.js")],
  };
}

function configPaths() {
  const home = homedir();
  const isWin = platform() === "win32";
  const isMac = platform() === "darwin";
  const appData = process.env.APPDATA || join(home, "AppData", "Roaming");

  return {
    cursor: join(home, ".cursor", "mcp.json"),
    claude: isWin
      ? join(appData, "Claude", "claude_desktop_config.json")
      : isMac
        ? join(home, "Library", "Application Support", "Claude", "claude_desktop_config.json")
        : join(home, ".config", "Claude", "claude_desktop_config.json"),
  };
}

function mergeConfig(path, label) {
  let cfg = { mcpServers: {} };
  if (existsSync(path)) {
    try {
      cfg = JSON.parse(readFileSync(path, "utf-8"));
      if (!cfg.mcpServers || typeof cfg.mcpServers !== "object") cfg.mcpServers = {};
    } catch (e) {
      console.error(`  [skip] ${label}: existing config at ${path} is not valid JSON: ${e.message}`);
      console.error(`         Edit it manually and add:\n${JSON.stringify({ winternals: getServerEntry() }, null, 2)}`);
      return false;
    }
    copyFileSync(path, path + ".bak");
    console.log(`  [bak]  saved existing config to ${path}.bak`);
  } else {
    mkdirSync(dirname(path), { recursive: true });
  }

  if (cfg.mcpServers.winternals) {
    console.log(`  [warn] ${label}: 'winternals' entry already exists, overwriting`);
  }
  cfg.mcpServers.winternals = getServerEntry();
  writeFileSync(path, JSON.stringify(cfg, null, 2) + "\n");
  console.log(`  [ok]   ${label} -> ${path}`);
  return true;
}

// ─── Main ───────────────────────────────────────────────────────────────────

async function main() {
  if (flags.printConfig) {
    console.log(JSON.stringify({ mcpServers: { winternals: getServerEntry() } }, null, 2));
    return;
  }

  console.log("winternals-mcp setup\n");

  if (!existsSync(MANUALS_DIR)) mkdirSync(MANUALS_DIR, { recursive: true });
  console.log(`[1/3] Downloading manuals to ${MANUALS_DIR}`);
  for (const pdf of PDFS) {
    try {
      await download(pdf);
    } catch (e) {
      console.error(`  [fail] ${pdf.name}: ${e.message}`);
      if (pdf.name !== "VMCS-Layout.pdf") {
        console.error("\n  Hard failure on a required PDF. You can:");
        console.error("    1. Re-run setup (network blip), or");
        console.error("    2. Download the file manually from the URL above and drop it in ./manuals/");
        process.exit(1);
      }
    }
  }

  if (flags.noBuild) {
    console.log("\n[2/3] Skipping build (--no-build).");
  } else {
    console.log("\n[2/3] Building indexes (this takes ~30-60s for the manuals on first run)");
    const npmCmd = platform() === "win32" ? "npm.cmd" : "npm";
    const r = spawnSync(npmCmd, ["run", "build"], { cwd: DIR, stdio: "inherit" });
    if (r.status !== 0) {
      console.error("Build failed. See output above.");
      process.exit(1);
    }
  }

  console.log("\n[3/3] MCP client registration");
  const paths = configPaths();
  if (flags.installCursor) mergeConfig(paths.cursor, "Cursor");
  if (flags.installClaude) mergeConfig(paths.claude, "Claude Desktop");
  if (!flags.installCursor && !flags.installClaude) {
    console.log("  (Skipped. Re-run with --install-cursor and/or --install-claude to register automatically.)");
    console.log("\n  Or paste this into your client's MCP config manually:");
    console.log(JSON.stringify({ mcpServers: { winternals: getServerEntry() } }, null, 2));
    console.log("\n  Common config locations:");
    console.log(`    Cursor:         ${paths.cursor}`);
    console.log(`    Claude Desktop: ${paths.claude}`);
  }

  console.log("\nDone. Restart your MCP client to pick up the new server.");
}

main().catch(e => { console.error(e); process.exit(1); });

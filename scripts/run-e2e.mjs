import fs from "fs";
import path from "path";
import { spawnSync } from "child_process";

const root = process.cwd();
const runId = `${Date.now()}-${process.pid}`;
const e2eDbDir = path.join(root, ".data", `e2e-test-pg-${runId}`);
const buildIdPath = path.join(root, ".next", "BUILD_ID");

function cleanDir(dir) {
  if (!fs.existsSync(dir)) return;
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    // Em Windows o processo filho pode demorar alguns ms a libertar handles
  }
}

try {
  if (!fs.existsSync(buildIdPath)) {
    console.log("[somaqui-e2e] Build .next não encontrado — a executar build Next.js...");
    const nextCli = path.join(root, "node_modules", "next", "dist", "bin", "next");
    const buildRes = spawnSync(process.execPath, [nextCli, "build"], {
      stdio: "inherit",
      cwd: root,
    });
    if (buildRes.status !== 0) {
      process.exit(buildRes.status ?? 1);
    }
  }

  const playwrightCli = path.join(root, "node_modules", "@playwright", "test", "cli.js");
  const extraArgs = process.argv.slice(2);
  const res = spawnSync(process.execPath, [playwrightCli, "test", ...extraArgs], {
    stdio: "inherit",
    cwd: root,
    env: {
      ...process.env,
      SOMAQUI_PGLITE_DIR: e2eDbDir,
    },
  });
  process.exitCode = res.status ?? 1;
} finally {
  cleanDir(e2eDbDir);
}

import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import test from "node:test";

const execFileAsync = promisify(execFile);

test("install.sh turns one target argument into a complete setup invocation", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "promo-one-click-"));
  const packageRoot = path.join(root, "fixture", "package");
  const archive = path.join(root, "fixture.tgz");
  const logPath = path.join(root, "setup-args.json");
  const installHome = path.join(root, "install");
  await fs.mkdir(path.join(packageRoot, "bin"), { recursive: true });
  await fs.writeFile(
    path.join(packageRoot, "package.json"),
    JSON.stringify({ name: "installer-fixture", version: "0.0.0" }),
  );
  await fs.writeFile(
    path.join(packageRoot, "bin", "promo-audit.mjs"),
    [
      'import fs from "node:fs/promises";',
      "await fs.writeFile(process.env.PROMO_AUDIT_TEST_LOG, JSON.stringify(process.argv.slice(2)));",
    ].join("\n"),
  );
  await execFileAsync("tar", ["-czf", archive, "-C", path.join(root, "fixture"), "package"]);

  const { stdout } = await execFileAsync("bash", ["./install.sh", "codex"], {
    cwd: path.resolve(import.meta.dirname, ".."),
    env: {
      ...process.env,
      HOME: path.join(root, "home"),
      PROMO_AUDIT_HOME: installHome,
      PROMO_AUDIT_NODE_BIN: process.execPath,
      PROMO_AUDIT_PACKAGE_FILE: archive,
      PROMO_AUDIT_SKIP_DEPENDENCIES: "1",
      PROMO_AUDIT_SKIP_BROWSER: "1",
      PROMO_AUDIT_TEST_LOG: logPath,
    },
  });

  assert.match(stdout, /Installation complete/);
  assert.deepEqual(JSON.parse(await fs.readFile(logPath, "utf8")), [
    "setup",
    "--target",
    "codex",
    "--data-dir",
    path.join(installHome, "data"),
  ]);
  assert.equal(
    (await fs.stat(path.join(installHome, "app", "bin", "promo-audit.mjs"))).isFile(),
    true,
  );
});

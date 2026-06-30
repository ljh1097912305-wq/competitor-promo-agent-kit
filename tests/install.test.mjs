import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { installSkill, skillName } from "../src/install.mjs";

test("installSkill copies a complete portable skill and protects existing installs", async () => {
  const destinationRoot = await fs.mkdtemp(path.join(os.tmpdir(), "promo-skill-"));
  const first = await installSkill({
    target: "custom",
    destinationRoot,
  });
  assert.equal(path.basename(first.destination), skillName());
  assert.equal(
    (await fs.stat(path.join(first.destination, "SKILL.md"))).isFile(),
    true,
  );
  assert.equal(
    (await fs.stat(path.join(first.destination, "references", "manifest-schema.md"))).isFile(),
    true,
  );
  await assert.rejects(
    installSkill({ target: "custom", destinationRoot }),
    /already exists/,
  );
  const replaced = await installSkill({
    target: "custom",
    destinationRoot,
    force: true,
  });
  assert.equal(replaced.destination, first.destination);
});

#!/usr/bin/env node

import { main } from "../src/cli.mjs";

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.stack || error.message : String(error)}\n`);
  process.exitCode = 1;
});

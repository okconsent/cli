#!/usr/bin/env node
import { run } from "./cli";

const code = await run(process.argv.slice(2), {
  env: process.env,
  cwd: process.cwd(),
  fetch,
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now: () => Date.now(),
  pollIntervalMs: 2000,
  stdout: (text) => {
    process.stdout.write(text);
  },
  stderr: (text) => {
    process.stderr.write(text);
  },
  terminal: Boolean(process.stdin.isTTY && process.stdout.isTTY),
});
process.exitCode = code;

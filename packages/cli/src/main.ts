#!/usr/bin/env node
import { run } from "./cli";
import { createPrompt } from "./prompt";

const code = await run(process.argv.slice(2), {
  env: process.env,
  cwd: process.cwd(),
  fetch,
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  pollIntervalMs: 2000,
  stdout: (text) => {
    process.stdout.write(text);
  },
  stderr: (text) => {
    process.stderr.write(text);
  },
  prompt: createPrompt(),
});
process.exitCode = code;
// A piped prompt may leave stdin open.
process.stdin.unref?.();

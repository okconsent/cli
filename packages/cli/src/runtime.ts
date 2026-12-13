/** Everything the commands need from the outside world, injectable for tests. */
export interface Runtime {
  env: Record<string, string | undefined>;
  cwd: string;
  fetch: typeof fetch;
  sleep: (ms: number) => Promise<void>;
  /** Milliseconds between polls of a running scan. */
  pollIntervalMs: number;
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  /** Asks for a value without echoing it; undefined when nothing can be asked. */
  prompt: (
    question: string,
    options: { secret: boolean },
  ) => Promise<string | undefined>;
}

/** A failure with a stable code; `exitCode` 2 means "approval required". */
export class CliError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly details: Record<string, unknown> | null = null,
    readonly exitCode: 1 | 2 = 1,
  ) {
    super(message);
    this.name = "CliError";
  }
}

/** What a command returns: data for `--json`, text for people. */
export interface Outcome {
  data: Record<string, unknown>;
  text: string;
  /** 1 for a result that is delivered but not a success (a failed verification). */
  exitCode?: 0 | 1;
}

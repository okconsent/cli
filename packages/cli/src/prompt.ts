import { createInterface, type Interface } from "node:readline";
import { Writable } from "node:stream";

/**
 * Asks for one value. On a terminal the answer is hidden when `secret`; when
 * input is piped, each call takes the next line.
 */
export function createPrompt() {
  let piped: Interface | undefined;
  const lines: string[] = [];
  let ended = false;
  const waiting: ((line: string | undefined) => void)[] = [];

  function pipedLine(): Promise<string | undefined> {
    if (!piped) {
      piped = createInterface({ input: process.stdin });
      piped.on("line", (line) => {
        const waiter = waiting.shift();
        if (waiter) waiter(line);
        else lines.push(line);
      });
      piped.on("close", () => {
        ended = true;
        for (const waiter of waiting.splice(0)) waiter(undefined);
      });
    }
    const next = lines.shift();
    if (next !== undefined) return Promise.resolve(next);
    if (ended) return Promise.resolve(undefined);
    return new Promise((resolve) => waiting.push(resolve));
  }

  return async (
    question: string,
    { secret }: { secret: boolean },
  ): Promise<string | undefined> => {
    if (!process.stdin.isTTY) return (await pipedLine())?.trim() || undefined;
    let muted = false;
    const output = new Writable({
      write(chunk, _encoding, done) {
        if (!muted) process.stderr.write(chunk);
        done();
      },
    });
    const rl = createInterface({
      input: process.stdin,
      output,
      terminal: true,
    });
    process.stderr.write(question);
    muted = secret;
    return new Promise((resolve) => {
      rl.question("", (answer) => {
        rl.close();
        if (secret) process.stderr.write("\n");
        resolve(answer.trim() || undefined);
      });
    });
  };
}

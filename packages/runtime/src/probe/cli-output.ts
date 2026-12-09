import { killProcessTree, spawnIsolatedCli } from "../drivers/shared.js";

export function readCliOutput(
  binary: string,
  args: readonly string[],
  cwd: string,
  timeoutMs: number
): Promise<string | undefined> {
  return new Promise((resolve) => {
    const child = spawnIsolatedCli(binary, args, cwd);
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    let bytes = 0;
    let finished = false;
    function finish(output?: string) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      killProcessTree(child, { force: true });
      child.stdout.destroy();
      child.stderr.destroy();
      resolve(output);
    }
    const timer = setTimeout(finish, timeoutMs);
    const collect = (buffers: Buffer[]) => (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > 256 * 1024) finish();
      else buffers.push(chunk);
    };
    child.on("error", () => finish());
    child.stdin.on("error", () => finish());
    child.stdout.on("data", collect(stdout));
    child.stderr.on("data", collect(stderr));
    child.once("close", (code) => {
      finish(code === 0 ? `${Buffer.concat(stdout)}\n${Buffer.concat(stderr)}` : undefined);
    });
    child.stdin.end();
  });
}

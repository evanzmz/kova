import { closeSync, openSync, readSync } from "node:fs";
import path from "node:path";

export function isNodeCliScript(binary: string): boolean {
  const extension = path.extname(binary);
  if (/^\.[cm]?js$/i.test(extension)) return true;
  if (extension || !path.isAbsolute(binary)) return false;

  // Some npm packages use an extensionless JavaScript entry point.
  try {
    const fd = openSync(binary, "r");
    try {
      const prefix = Buffer.alloc(128);
      const length = readSync(fd, prefix);
      const firstLine = prefix.toString("utf8", 0, length).split(/\r?\n/, 1)[0];
      return /^#!\s*(?:.*[ /\\])?node(?:\.exe)?(?:\s|$)/i.test(firstLine);
    } finally {
      closeSync(fd);
    }
  } catch {
    return false;
  }
}

export function resolveCliInvocation(binary: string, args: readonly string[]) {
  return isNodeCliScript(binary)
    ? { command: process.execPath, args: [binary, ...args] }
    : { command: binary, args: [...args] };
}

import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

const KEY_LENGTH = 64;

/**
 * Hashes a user password with Node built-in `scrypt` and a random 16-byte salt.
 * Format: `scrypt$<saltHex>$<derivedKeyHex>`
 */
export function hashPassword(plainPassword: string): string {
  const salt = randomBytes(16).toString("hex");
  const derived = scryptSync(plainPassword, salt, KEY_LENGTH).toString("hex");
  return `scrypt$${salt}$${derived}`;
}

/**
 * Constant-time password verification against a stored `scrypt` hash.
 */
export function verifyPassword(
  plainPassword: string,
  storedHash: string | null | undefined
): boolean {
  if (!storedHash) return false;
  const parts = storedHash.split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;

  try {
    const expectedBuf = Buffer.from(expectedHex, "hex");
    const actualBuf = scryptSync(plainPassword, salt, expectedBuf.length);
    if (actualBuf.length !== expectedBuf.length) return false;
    return timingSafeEqual(actualBuf, expectedBuf);
  } catch {
    return false;
  }
}

import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

const ALGORITHM = "aes-256-gcm";
const IV_BYTES = 12;
const VERSION_PREFIX = "v1";

let warnedFallbackKey = false;

function resolveEncryptionKey(seedPrefix = "kova-local-dev-key"): Buffer {
  const raw = (process.env.KOVA_ENCRYPTION_KEY ?? process.env.MIZAI_ENCRYPTION_KEY)?.trim();
  if (raw && raw.length >= 16) {
    return createHash("sha256").update(raw, "utf8").digest();
  }

  if (!warnedFallbackKey) {
    warnedFallbackKey = true;
    console.warn(
      "[crypto] KOVA_ENCRYPTION_KEY is not set; using deterministic local development key derivation. Set KOVA_ENCRYPTION_KEY in .env for production."
    );
  }

  // Deterministic local dev fallback derived from DATABASE_URL or local salt so restarts decrypt cleanly.
  const devSeed = `${seedPrefix}::${process.env.DATABASE_URL ?? "postgresql://localhost:5432/kova"}`;
  return createHash("sha256").update(devSeed, "utf8").digest();
}

/**
 * Encrypts a secret string with AES-256-GCM into a self-contained token:
 * `v1:<iv_b64>:<tag_b64>:<ciphertext_b64>`.
 */
export function encryptSecret(plaintext: string): string {
  const key = resolveEncryptionKey();
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return [
    VERSION_PREFIX,
    iv.toString("base64"),
    authTag.toString("base64"),
    encrypted.toString("base64"),
  ].join(":");
}

/**
 * Decrypts a token produced by `encryptSecret`.
 */
export function decryptSecret(encoded: string): string {
  const parts = encoded.split(":");
  if (parts.length !== 4 || parts[0] !== VERSION_PREFIX) {
    throw new Error("Invalid encrypted secret format");
  }

  const [, ivB64, tagB64, cipherB64] = parts;
  const iv = Buffer.from(ivB64, "base64");
  const authTag = Buffer.from(tagB64, "base64");
  const ciphertext = Buffer.from(cipherB64, "base64");

  const decryptWithKey = (key: Buffer): string => {
    const decipher = createDecipheriv(ALGORITHM, key, iv);
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return decrypted.toString("utf8");
  };

  try {
    return decryptWithKey(resolveEncryptionKey("kova-local-dev-key"));
  } catch (primaryErr) {
    // Fallback for secrets encrypted before the mizai -> kova rename
    try {
      return decryptWithKey(resolveEncryptionKey("mizai-local-dev-key"));
    } catch {
      throw primaryErr;
    }
  }
}

/**
 * Produces a non-reversible display mask such as `sk-••••1234`.
 */
export function maskApiKey(rawKey: string): string {
  const trimmed = rawKey.trim();
  if (!trimmed) return "";
  if (trimmed.length <= 8) {
    return `${trimmed.slice(0, 2)}••••`;
  }
  const prefix = trimmed.slice(0, Math.min(4, trimmed.length - 4));
  const suffix = trimmed.slice(-4);
  return `${prefix}••••${suffix}`;
}

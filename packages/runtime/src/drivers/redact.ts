/**
 * Secret redaction & PostgreSQL text sanitization ported from Multica's
 * `server/pkg/redact/redact.go` and `util.SanitizeTextForPostgres`.
 *
 * Runs locally inside `@kova/runtime` before any CLI output or error text leaves
 * the user's machine so credentials never reach the database or SSE broadcasts.
 */

interface SecretPattern {
  re: RegExp;
  replacement: string;
}

const SECRET_PATTERNS: readonly SecretPattern[] = [
  // AWS access key IDs
  { re: /\bAKIA[0-9A-Z]{16}\b/g, replacement: "[REDACTED AWS KEY]" },
  // AWS secret access keys
  {
    re: /(?:aws_secret_access_key|secret_?access_?key)\s*[=:]\s*[A-Za-z0-9/+=]{40}/gi,
    replacement: "[REDACTED AWS SECRET]",
  },
  // PEM private keys (multi-line)
  {
    re: /-----BEGIN[A-Z\s]*PRIVATE KEY-----[\s\S]*?-----END[A-Z\s]*PRIVATE KEY-----/g,
    replacement: "[REDACTED PRIVATE KEY]",
  },
  // GitHub tokens (classic + fine-grained)
  {
    re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9_]{36,255}\b/g,
    replacement: "[REDACTED GITHUB TOKEN]",
  },
  { re: /\bgithub_pat_[A-Za-z0-9_]{20,255}\b/g, replacement: "[REDACTED GITHUB TOKEN]" },
  // OpenAI / Anthropic API keys
  { re: /\bsk-[A-Za-z0-9_-]{20,}\b/g, replacement: "[REDACTED API KEY]" },
  // Slack tokens
  { re: /\bxox[bporase]-[A-Za-z0-9-]{10,}\b/g, replacement: "[REDACTED SLACK TOKEN]" },
  { re: /\bxapp-[A-Za-z0-9-]{10,}\b/g, replacement: "[REDACTED SLACK TOKEN]" },
  // GitLab PATs
  { re: /\bglpat-[A-Za-z0-9_-]{20,}\b/g, replacement: "[REDACTED GITLAB TOKEN]" },
  // Kova runtime tokens (`mrt_...`) & Multica tokens (`mat_/mul_/mdt_/mcn_`)
  { re: /\bmrt_[A-Za-z0-9_-]{16,}\b/g, replacement: "[REDACTED_KOVA_TOKEN]" },
  { re: /\b(?:mat|mul|mdt|mcn)_[0-9a-fA-F]{40}\b/g, replacement: "[REDACTED_TOKEN]" },
  // Google API keys
  { re: /\bAIza[0-9A-Za-z_-]{35}(?=[^0-9A-Za-z_-]|$)/g, replacement: "[REDACTED GOOGLE API KEY]" },
  // Stripe live keys
  { re: /\b(?:sk|rk)_live_[0-9A-Za-z]{16,}\b/g, replacement: "[REDACTED STRIPE KEY]" },
  // JWT tokens
  {
    re: /\bey[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
    replacement: "[REDACTED JWT]",
  },
  // Generic Bearer token
  { re: /\bBearer\s+[A-Za-z0-9\-._~+/]+=*\b/gi, replacement: "Bearer [REDACTED]" },
  // Database / broker URLs with embedded credentials
  {
    re: /(?:postgres|mysql|mongodb|redis|amqp)(?:ql)?:\/\/[^:\s]+:[^@\s]+@/gi,
    replacement: "[REDACTED CONNECTION STRING]@",
  },
  // Generic KEY=value credential assignments
  {
    re: /\b(?:API_KEY|API_SECRET|SECRET_KEY|ACCESS_TOKEN|AUTH_TOKEN|PRIVATE_KEY|DATABASE_URL|DB_PASSWORD|DB_URL|REDIS_URL)\s*[=:]\s*\S+/gi,
    replacement: "[REDACTED CREDENTIAL]",
  },
];

/**
 * Strips NUL bytes and lone UTF-16 surrogates that PostgreSQL UTF-8 rejects.
 */
export function sanitizeTextForPostgres(raw: string): string {
  if (!raw) return "";
  const noNul = raw.replace(/\u0000/g, "");
  // Replace lone UTF-16 surrogates with U+FFFD so Postgres UTF-8 accepts the payload
  return noNul.replace(
    /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g,
    "\uFFFD"
  );
}

/**
 * Redacts common secret patterns and sanitizes control bytes for persistence.
 */
export function redactAndSanitizeText(raw: string): string {
  let out = sanitizeTextForPostgres(raw);
  if (!out) return out;
  for (const pattern of SECRET_PATTERNS) {
    pattern.re.lastIndex = 0;
    out = out.replace(pattern.re, pattern.replacement);
  }
  return out;
}

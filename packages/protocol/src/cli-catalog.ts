export type LocalCliProtocol =
  "agy" | "claude" | "codex" | "pi" | "acp" | "stream-json" | "zcode" | "external";

export interface LocalCliSpec {
  readonly provider: LocalCliProvider;
  readonly command: string;
  readonly commandAliases?: readonly string[];
  readonly displayName: string;
  readonly envOverride: string;
  readonly altEnvOverride?: string;
  readonly modelEnv?: string;
  readonly minVersion?: string;
  readonly versionArgs?: readonly string[];
  readonly protocol: LocalCliProtocol;
  readonly acpArgs?: readonly string[];
  readonly acpProbeTimeoutMs?: number;
  readonly acpSessionFlags?: { readonly model: string; readonly reasoningEffort?: string };
  /** The native model setter changes only the temporary ACP session used for discovery. */
  readonly acpProbeSessionModelOptions?: boolean;
  readonly brandHint: string;
}

export const LOCAL_CLI_PROVIDERS = [
  "agy",
  "claude",
  "codebuddy",
  "codearts",
  "codex",
  "copilot",
  "cursor",
  "dsh",
  "deveco",
  "grok",
  "hermes",
  "kimi",
  "kiro",
  "mcode",
  "muse",
  "zcode",
  "openclaw",
  "opencode",
  "pi",
  "omp",
  "qoder",
  "qoderclicn",
  "qwen",
  "qwenpaw",
  "amp",
  "droid",
  "reasonix",
  "traecli",
  "dim",
  "devin",
  "zeroclaw",
] as const;

export type LocalCliProvider = (typeof LOCAL_CLI_PROVIDERS)[number];

/**
 * Unified 31-CLI local runtime registry aligned with Multica's
 * `install-agent-runtime` docs and `agents_probe.go` / `version.go`.
 */
export const LOCAL_CLI_CATALOG: readonly LocalCliSpec[] = [
  {
    provider: "agy",
    command: "agy",
    displayName: "Antigravity CLI",
    envOverride: "KOVA_AGY_PATH",
    altEnvOverride: "KOVA_ANTIGRAVITY_PATH",
    modelEnv: "KOVA_AGY_MODEL",
    minVersion: "1.1.10",
    protocol: "agy",
    brandHint: "antigravity",
  },
  {
    provider: "claude",
    command: "claude",
    displayName: "Claude Code",
    envOverride: "KOVA_CLAUDE_PATH",
    modelEnv: "KOVA_CLAUDE_MODEL",
    minVersion: "2.0.0",
    protocol: "claude",
    brandHint: "claude-code",
  },
  {
    provider: "codebuddy",
    command: "codebuddy",
    commandAliases: ["codebuddy-code", "cbc"],
    displayName: "CodeBuddy Code",
    envOverride: "KOVA_CODEBUDDY_PATH",
    modelEnv: "KOVA_CODEBUDDY_MODEL",
    protocol: "stream-json",
    acpArgs: ["--acp"],
    acpSessionFlags: { model: "--model" },
    brandHint: "codebuddy",
  },
  {
    provider: "codearts",
    command: "codearts",
    displayName: "CodeArts",
    envOverride: "KOVA_CODEARTS_PATH",
    modelEnv: "KOVA_CODEARTS_MODEL",
    protocol: "external",
    brandHint: "codearts",
  },
  {
    provider: "codex",
    command: "codex",
    displayName: "Codex CLI",
    envOverride: "KOVA_CODEX_PATH",
    modelEnv: "KOVA_CODEX_MODEL",
    minVersion: "0.100.0",
    protocol: "codex",
    brandHint: "codex",
  },
  {
    provider: "copilot",
    command: "copilot",
    displayName: "GitHub Copilot CLI",
    envOverride: "KOVA_COPILOT_PATH",
    modelEnv: "KOVA_COPILOT_MODEL",
    minVersion: "1.0.0",
    protocol: "external",
    acpArgs: ["--acp"],
    brandHint: "copilot",
  },
  {
    provider: "cursor",
    command: "cursor-agent",
    displayName: "Cursor Agent",
    envOverride: "KOVA_CURSOR_PATH",
    modelEnv: "KOVA_CURSOR_MODEL",
    protocol: "stream-json",
    brandHint: "cursor",
  },
  {
    provider: "dsh",
    command: "dsh",
    displayName: "DeepSeek Harness",
    envOverride: "KOVA_DSH_PATH",
    modelEnv: "KOVA_DSH_MODEL",
    protocol: "external",
    acpArgs: ["--profile", "acp"],
    acpProbeTimeoutMs: 25_000,
    acpProbeSessionModelOptions: true,
    brandHint: "deepseek",
  },
  {
    provider: "deveco",
    command: "deveco",
    displayName: "DevEco Code",
    envOverride: "KOVA_DEVECO_PATH",
    modelEnv: "KOVA_DEVECO_MODEL",
    protocol: "external",
    brandHint: "deveco",
  },
  {
    provider: "grok",
    command: "grok",
    displayName: "Grok Build",
    envOverride: "KOVA_GROK_PATH",
    modelEnv: "KOVA_GROK_MODEL",
    minVersion: "0.2.89",
    protocol: "acp",
    acpArgs: ["agent", "--always-approve", "stdio"],
    brandHint: "grok",
  },
  {
    provider: "hermes",
    command: "hermes",
    displayName: "Hermes Agent",
    envOverride: "KOVA_HERMES_PATH",
    modelEnv: "KOVA_HERMES_MODEL",
    versionArgs: ["acp", "--version"],
    protocol: "acp",
    acpArgs: ["acp"],
    brandHint: "hermes",
  },
  {
    provider: "kimi",
    command: "kimi",
    displayName: "Kimi CLI",
    envOverride: "KOVA_KIMI_PATH",
    modelEnv: "KOVA_KIMI_MODEL",
    protocol: "acp",
    acpArgs: ["acp"],
    acpProbeSessionModelOptions: true,
    brandHint: "kimi",
  },
  {
    provider: "kiro",
    command: "kiro-cli",
    displayName: "Kiro CLI",
    envOverride: "KOVA_KIRO_PATH",
    modelEnv: "KOVA_KIRO_MODEL",
    protocol: "acp",
    acpArgs: ["acp"],
    brandHint: "kiro",
  },
  {
    provider: "mcode",
    command: "mcode",
    displayName: "MiniMax Code",
    envOverride: "KOVA_MCODE_PATH",
    minVersion: "0.1.2",
    protocol: "acp",
    acpArgs: ["acp"],
    brandHint: "minimax",
  },
  {
    provider: "muse",
    command: "muse",
    displayName: "Muse Code",
    envOverride: "KOVA_MUSE_PATH",
    modelEnv: "KOVA_MUSE_MODEL",
    minVersion: "1.4.10",
    protocol: "external",
    brandHint: "muse",
  },
  {
    provider: "zcode",
    command: "zcode",
    displayName: "ZCode",
    envOverride: "KOVA_ZCODE_PATH",
    modelEnv: "KOVA_ZCODE_MODEL",
    minVersion: "0.16.0",
    protocol: "zcode",
    brandHint: "zhipu",
  },
  {
    provider: "openclaw",
    command: "openclaw",
    displayName: "OpenClaw",
    envOverride: "KOVA_OPENCLAW_PATH",
    modelEnv: "KOVA_OPENCLAW_MODEL",
    protocol: "external",
    acpArgs: ["acp"],
    acpProbeTimeoutMs: 30_000,
    brandHint: "openclaw",
  },
  {
    provider: "opencode",
    command: "opencode",
    displayName: "OpenCode",
    envOverride: "KOVA_OPENCODE_PATH",
    modelEnv: "KOVA_OPENCODE_MODEL",
    minVersion: "1.1.54",
    protocol: "acp",
    acpArgs: ["acp"],
    acpProbeSessionModelOptions: true,
    brandHint: "opencode",
  },
  {
    provider: "pi",
    command: "pi",
    displayName: "Pi CLI",
    envOverride: "KOVA_PI_PATH",
    modelEnv: "KOVA_PI_MODEL",
    protocol: "pi",
    brandHint: "pi",
  },
  {
    provider: "omp",
    command: "omp",
    displayName: "Oh-My-Pi",
    envOverride: "KOVA_OMP_PATH",
    modelEnv: "KOVA_OMP_MODEL",
    protocol: "pi",
    brandHint: "pi",
  },
  {
    provider: "qoder",
    command: "qodercli",
    commandAliases: ["qoder"],
    displayName: "Qoder CLI",
    envOverride: "KOVA_QODER_PATH",
    modelEnv: "KOVA_QODER_MODEL",
    protocol: "acp",
    acpArgs: ["--acp"],
    acpSessionFlags: { model: "--model", reasoningEffort: "--reasoning-effort" },
    brandHint: "qoder",
  },
  {
    provider: "qoderclicn",
    command: "qoderclicn",
    commandAliases: ["qodercn", "qoder-cn"],
    displayName: "Qoder CN CLI",
    envOverride: "KOVA_QODERCLICN_PATH",
    modelEnv: "KOVA_QODERCLICN_MODEL",
    protocol: "acp",
    acpArgs: ["--acp"],
    acpSessionFlags: { model: "--model", reasoningEffort: "--reasoning-effort" },
    brandHint: "qoder",
  },
  {
    provider: "qwen",
    command: "qwen",
    displayName: "Qwen Code",
    envOverride: "KOVA_QWEN_PATH",
    modelEnv: "KOVA_QWEN_MODEL",
    minVersion: "0.20.0",
    protocol: "stream-json",
    acpProbeSessionModelOptions: true,
    brandHint: "qwen",
  },
  {
    provider: "qwenpaw",
    command: "qwenpaw",
    displayName: "QwenPaw",
    envOverride: "KOVA_QWENPAW_PATH",
    protocol: "acp",
    acpArgs: ["acp"],
    brandHint: "qwen",
  },
  {
    provider: "amp",
    command: "amp",
    displayName: "Amp",
    envOverride: "KOVA_AMP_PATH",
    modelEnv: "KOVA_AMP_MODEL",
    versionArgs: ["version"],
    protocol: "stream-json",
    brandHint: "amp",
  },
  {
    provider: "droid",
    command: "droid",
    displayName: "Factory Droid",
    envOverride: "KOVA_DROID_PATH",
    modelEnv: "KOVA_DROID_MODEL",
    minVersion: "1.8.0",
    protocol: "stream-json",
    brandHint: "droid",
  },
  {
    provider: "reasonix",
    command: "reasonix",
    displayName: "Reasonix",
    envOverride: "KOVA_REASONIX_PATH",
    modelEnv: "KOVA_REASONIX_MODEL",
    protocol: "acp",
    acpArgs: ["acp"],
    brandHint: "deepseek",
  },
  {
    provider: "traecli",
    command: "traecli",
    displayName: "TRAE CLI",
    envOverride: "KOVA_TRAECLI_PATH",
    modelEnv: "KOVA_TRAECLI_MODEL",
    protocol: "acp",
    acpArgs: ["acp", "serve", "--yolo"],
    brandHint: "trae",
  },
  {
    provider: "dim",
    command: "dim",
    displayName: "Dim",
    envOverride: "KOVA_DIM_PATH",
    modelEnv: "KOVA_DIM_MODEL",
    minVersion: "0.3.10",
    protocol: "acp",
    acpArgs: ["acp"],
    brandHint: "dim",
  },
  {
    provider: "devin",
    command: "devin",
    displayName: "Devin CLI",
    envOverride: "KOVA_DEVIN_PATH",
    modelEnv: "KOVA_DEVIN_MODEL",
    minVersion: "3000.3.22",
    protocol: "acp",
    acpArgs: ["acp"],
    brandHint: "devin",
  },
  {
    provider: "zeroclaw",
    command: "zeroclaw",
    displayName: "ZeroClaw",
    envOverride: "KOVA_ZEROCLAW_PATH",
    minVersion: "0.8.0",
    protocol: "acp",
    acpArgs: ["acp"],
    brandHint: "zeroclaw",
  },
] as const;

export const LOCAL_CLI_SPEC_BY_PROVIDER: Readonly<Record<LocalCliProvider, LocalCliSpec>> =
  Object.fromEntries(LOCAL_CLI_CATALOG.map((spec) => [spec.provider, spec])) as Record<
    LocalCliProvider,
    LocalCliSpec
  >;

export const LOCAL_CLI_PROVIDER_SET: ReadonlySet<string> = new Set<string>(LOCAL_CLI_PROVIDERS);

export function isLocalCliProvider(value: string): value is LocalCliProvider {
  return LOCAL_CLI_PROVIDER_SET.has(value);
}

export function getLocalCliSpec(provider: string): LocalCliSpec | undefined {
  if (!isLocalCliProvider(provider)) return undefined;
  return LOCAL_CLI_SPEC_BY_PROVIDER[provider];
}

export function getLocalCliDisplayName(provider: string): string {
  if (provider === "cloud-harness") return "云端 Harness";
  return getLocalCliSpec(provider)?.displayName ?? provider;
}

export function getLocalCliBrandHint(provider: string): string {
  if (provider === "cloud-harness") return "pi";
  return getLocalCliSpec(provider)?.brandHint ?? provider;
}

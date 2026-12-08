import { Avatar, Style } from "@dicebear/core";
import pixelArtDefinition from "@dicebear/styles/pixel-art.json";
import type { UserAvatarTone } from "@kova/protocol";

export const PIXEL_ART_AVATAR_PREFIX = "dicebear:pixel-art:";

const pixelArtStyle = new Style(pixelArtDefinition);
const pixelArtDataUriCache = new Map<string, string>();
const MAX_CACHE_ENTRIES = 500;

export const CURATED_PIXEL_ART_SEEDS: readonly string[] = [
  "Felix",
  "Luna",
  "Kova",
  "Milo",
  "Nova",
  "Aria",
  "Leo",
  "Zoe",
  "Kai",
  "Coco",
  "Sora",
  "Taro",
  "Yuki",
  "Finn",
  "Ruby",
  "Otis",
  "Sage",
  "Boba",
  "Echo",
  "Momo",
  "Vega",
  "Nori",
  "Kiki",
  "Juno",
] as const;

const RANDOM_SEED_PREFIXES = [
  "Pixel",
  "Retro",
  "Arcade",
  "Sprite",
  "Neon",
  "Orbit",
  "Comet",
  "Mochi",
  "Bento",
  "Cloud",
  "Spark",
  "Frost",
  "Maple",
  "Coral",
  "Amber",
  "Prism",
  "Pulse",
  "Drift",
  "Cinder",
  "Lumen",
  "Kestrel",
  "Zephyr",
  "Quill",
  "Pebble",
] as const;

export interface AvatarToneOption {
  value: UserAvatarTone;
  label: string;
  backdropClass: string;
  fallbackClass: string;
  swatchClass: string;
}

export const AVATAR_TONE_OPTIONS: readonly AvatarToneOption[] = [
  {
    value: "neutral",
    label: "浅灰",
    backdropClass: "bg-muted",
    fallbackClass: "bg-muted text-foreground",
    swatchClass: "bg-zinc-200 dark:bg-zinc-700",
  },
  {
    value: "blue",
    label: "晴蓝",
    backdropClass: "bg-sky-100 dark:bg-sky-950/75",
    fallbackClass: "bg-sky-100 text-sky-800 dark:bg-sky-950/75 dark:text-sky-200",
    swatchClass: "bg-sky-300 dark:bg-sky-600",
  },
  {
    value: "violet",
    label: "暮紫",
    backdropClass: "bg-violet-100 dark:bg-violet-950/75",
    fallbackClass: "bg-violet-100 text-violet-800 dark:bg-violet-950/75 dark:text-violet-200",
    swatchClass: "bg-violet-300 dark:bg-violet-600",
  },
  {
    value: "emerald",
    label: "薄荷",
    backdropClass: "bg-emerald-100 dark:bg-emerald-950/75",
    fallbackClass: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/75 dark:text-emerald-200",
    swatchClass: "bg-emerald-300 dark:bg-emerald-600",
  },
  {
    value: "amber",
    label: "暖杏",
    backdropClass: "bg-amber-100 dark:bg-amber-950/75",
    fallbackClass: "bg-amber-100 text-amber-800 dark:bg-amber-950/75 dark:text-amber-200",
    swatchClass: "bg-amber-300 dark:bg-amber-600",
  },
] as const;

const TONE_MAP: Record<UserAvatarTone, AvatarToneOption> = Object.fromEntries(
  AVATAR_TONE_OPTIONS.map((option) => [option.value, option])
) as Record<UserAvatarTone, AvatarToneOption>;

export function getUserAvatarToneOption(tone?: UserAvatarTone): AvatarToneOption {
  return (tone && TONE_MAP[tone]) || TONE_MAP.neutral;
}

export function buildPixelArtAvatarValue(seed: string): string {
  const normalized = seed.trim();
  return `${PIXEL_ART_AVATAR_PREFIX}${normalized || "Felix"}`;
}

export function parsePixelArtSeed(avatar?: string | null): string | null {
  if (!avatar) return null;
  const trimmed = avatar.trim();
  if (!trimmed.startsWith(PIXEL_ART_AVATAR_PREFIX)) return null;
  const seed = trimmed.slice(PIXEL_ART_AVATAR_PREFIX.length).trim();
  return seed || null;
}

export function getPixelArtAvatarSvg(seed: string, size = 128): string {
  const normalized = seed.trim() || "Felix";
  const avatar = new Avatar(pixelArtStyle, { seed: normalized, size });
  return avatar.toString();
}

export function getPixelArtAvatarDataUri(seed: string): string {
  const normalized = seed.trim() || "Felix";
  const cached = pixelArtDataUriCache.get(normalized);
  if (cached) return cached;

  const avatar = new Avatar(pixelArtStyle, { seed: normalized, size: 128 });
  const dataUri = avatar.toDataUri();

  if (pixelArtDataUriCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = pixelArtDataUriCache.keys().next().value;
    if (oldestKey !== undefined) {
      pixelArtDataUriCache.delete(oldestKey);
    }
  }
  pixelArtDataUriCache.set(normalized, dataUri);
  return dataUri;
}

export function generateRandomPixelArtSeeds(
  count: number,
  exclude?: ReadonlySet<string>
): string[] {
  const results: string[] = [];
  const seen = new Set<string>(exclude);
  let guard = 0;

  while (results.length < count && guard < count * 12) {
    guard += 1;
    const prefix = RANDOM_SEED_PREFIXES[Math.floor(Math.random() * RANDOM_SEED_PREFIXES.length)];
    const suffix = Math.floor(100 + Math.random() * 900);
    const candidate = `${prefix}-${suffix}`;
    if (seen.has(candidate)) continue;
    seen.add(candidate);
    results.push(candidate);
  }

  return results;
}

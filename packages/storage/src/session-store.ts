import type { ExecutionSurface } from "@kova/protocol";
import { resolveSessionStorageKey } from "./paths";
import type { StorageAdapter, TenantStorageContext } from "./types";

export type SessionTranscriptEntry = Record<string, unknown>;

export interface SessionSnapshotTarget {
  surface: ExecutionSurface;
  tenant: TenantStorageContext;
  scopeId: string;
}

export async function writeSessionSnapshotToStorage(
  storage: StorageAdapter,
  target: SessionSnapshotTarget,
  entries: SessionTranscriptEntry[]
): Promise<string | null> {
  if (entries.length === 0) return null;
  const key = resolveSessionStorageKey(target);
  const jsonl = `${entries.map((entry) => JSON.stringify(entry)).join("\n")}\n`;
  await storage.writeFile(key, jsonl);
  return key;
}

export async function readSessionSnapshotFromStorage(
  storage: StorageAdapter,
  target: SessionSnapshotTarget
): Promise<SessionTranscriptEntry[]> {
  const key = resolveSessionStorageKey(target);
  const raw = await storage.readText(key);
  if (!raw) return [];

  const entries: SessionTranscriptEntry[] = [];
  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      entries.push(JSON.parse(trimmed) as SessionTranscriptEntry);
    } catch {
      // Skip malformed line gracefully
    }
  }
  return entries;
}

export async function deleteSessionSnapshotFromStorage(
  storage: StorageAdapter,
  target: SessionSnapshotTarget
): Promise<void> {
  const key = resolveSessionStorageKey(target);
  await storage.deleteFile(key);
}

import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import type { PiExtensionAPI } from "../pi-types.js";
import type { KovaToolContext } from "../types.js";

/**
 * Unified Sandbox Initialization Hook (`session_start`):
 * - Ensures tenant volume subdirectories exist inside Cloud Harness Sandboxes.
 * - Central engineering entry point for any future sandbox bootstrap logic
 *   (e.g., workspace pre-checks, custom env setup, skill hydration) that ships inside the image.
 */
export function registerSandboxInitHook(pi: PiExtensionAPI, getCtx: () => KovaToolContext): void {
  pi.on("session_start", async () => {
    const ctx = getCtx();
    const dirsToEnsure: string[] = [];

    if (ctx.userVolumeDir && existsSync(ctx.userVolumeDir)) {
      dirsToEnsure.push(
        path.join(ctx.userVolumeDir, "files"),
        path.join(ctx.userVolumeDir, "sessions"),
        path.join(ctx.userVolumeDir, "skills")
      );
    }

    if (ctx.workspaceVolumeDir && existsSync(ctx.workspaceVolumeDir)) {
      dirsToEnsure.push(
        path.join(ctx.workspaceVolumeDir, "files"),
        path.join(ctx.workspaceVolumeDir, "uploads"),
        path.join(ctx.workspaceVolumeDir, "artifacts"),
        path.join(ctx.workspaceVolumeDir, "rooms"),
        path.join(ctx.workspaceVolumeDir, "tasks"),
        path.join(ctx.workspaceVolumeDir, "sessions")
      );
    }

    if (dirsToEnsure.length === 0) return;

    await Promise.all(dirsToEnsure.map((dir) => mkdir(dir, { recursive: true }).catch(() => {})));
  });
}

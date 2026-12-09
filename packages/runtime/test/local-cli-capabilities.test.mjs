import assert from "node:assert/strict";
import { chmod, copyFile, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { LOCAL_CLI_CATALOG } from "@kova/protocol";
import { runCliDriver } from "../dist/drivers/index.js";
import { probeLocalCliCapabilities } from "../dist/probe/capabilities.js";
import { probeRuntimeModelCatalog } from "../dist/probe/model-catalog.js";
import { runWithConcurrency } from "../dist/probe/index.js";

const client = { onDelta() {}, onTool() {}, onFileAsset() {} };
const bridge = { serverUrl: "http://127.0.0.1:1", runtimeToken: "fixture", kind: "local" };
const nativeCatalog = new Set(["codex", "claude", "pi", "omp"]);
const fallbackACP = new Set(["cursor", "qwen", "codebuddy"]);
const modelOnly = new Set(["copilot", "grok"]);
const expectedUnsupported = new Set(["codearts", "deveco", "muse", "zcode"]);

test("all 31 upstream profiles discover and report only their exercised interface", async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "kova-cli-contract-"));
  const original = new Map(
    LOCAL_CLI_CATALOG.map((spec) => [spec.envOverride, process.env[spec.envOverride]])
  );
  const fakePaths = new Map();
  try {
    for (const spec of LOCAL_CLI_CATALOG) {
      const fake = path.join(dir, spec.provider + ".mjs");
      await copyFile(new URL("./fixtures/local-cli-agent.mjs", import.meta.url), fake);
      await chmod(fake, 0o700);
      process.env[spec.envOverride] = fake;
      fakePaths.set(spec.provider, fake);
    }
    const audited = await probeLocalCliCapabilities(dir, "fixture");
    assert.equal(audited.length, 31);
    for (const row of audited) assert.equal(row.detection, "detected", row.provider);
    await runWithConcurrency(audited, 5, async (row) => {
      await t.test(row.provider, async () => {
        if (expectedUnsupported.has(row.provider)) {
          assert.equal(row.chat, "no-driver-verified");
          assert.deepEqual(row.models, []);
          const unavailable = await runCliDriver(
            {
              provider: row.provider,
              binaryPath: fakePaths.get(row.provider),
              scopeId: "fixture",
              scopeType: "agent_chat",
              prompt: "fixture",
            },
            dir,
            bridge,
            AbortSignal.timeout(5000),
            client
          );
          assert.match(unavailable.error, /尚未接入执行驱动/);
          return;
        }
        const effortOnly = row.provider === "openclaw";
        const expectCatalog =
          !effortOnly && (nativeCatalog.has(row.provider) || row.chat === "acp-session-verified");
        assert.equal(Boolean(row.models?.length), expectCatalog);
        const model = row.models?.find(({ id }) => id === "second" || id === "fixture/second");
        if (modelOnly.has(row.provider)) {
          assert.ok(row.models.every(({ reasoningEfforts }) => reasoningEfforts === undefined));
        } else if (expectCatalog) {
          assert.ok(row.models[0].reasoningEfforts.includes("high"));
        }
        const reasoningEffort = row.provider === "qwen" ? "ExtraDeep" : "high";
        const selectedEffort =
          effortOnly || (model && !modelOnly.has(row.provider)) ? reasoningEffort : undefined;
        if (effortOnly) {
          assert.equal(row.chat, "acp-session-verified");
          assert.deepEqual(row.sessionReasoning, {
            reasoningEfforts: ["low", "high"],
            automaticReasoningEffort: "low",
          });
        }
        if (row.provider === "qwen") {
          assert.ok(model?.reasoningEfforts.includes("ExtraDeep"));
          assert.ok(!row.models[0].reasoningEfforts.includes("ExtraDeep"));
        }
        const needsProvider = row.protocol === "pi";
        const detected = fallbackACP.has(row.provider)
          ? await probeRuntimeModelCatalog(
              {
                provider: row.provider,
                binaryPath: fakePaths.get(row.provider),
                displayName: row.name,
              },
              dir,
              "fixture"
            )
          : undefined;
        if (fallbackACP.has(row.provider)) assert.ok(detected?.discoveredAcpArgs);
        const result = await runCliDriver(
          {
            provider: row.provider,
            binaryPath: fakePaths.get(row.provider),
            scopeId: "fixture",
            scopeType: "agent_chat",
            prompt: "fixture",
            ...(model ? { modelId: needsProvider ? "second" : model.id } : {}),
            reasoningEffort: selectedEffort,
            ...(needsProvider ? { modelProvider: "fixture" } : {}),
          },
          dir,
          bridge,
          AbortSignal.timeout(8000),
          client,
          detected?.discoveredAcpArgs
        );
        assert.equal(result.error, undefined);
        assert.match(result.content, /^KOVA_PROTOCOL_FIXTURE/);
        if (model) {
          assert.match(result.content, /\/second(?:\/|$)/);
        }
        if (selectedEffort) assert.ok(result.content.includes(selectedEffort));
      });
    });
  } finally {
    for (const [key, value] of original) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await rm(dir, { recursive: true, force: true });
  }
});

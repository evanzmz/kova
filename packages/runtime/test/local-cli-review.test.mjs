import assert from "node:assert/strict";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { startAcpClient } from "../dist/drivers/acp-rpc.js";
import { runCliDriver } from "../dist/drivers/index.js";
import { readCliOutput } from "../dist/probe/cli-output.js";
import { probeLocalClisDetailed } from "../dist/probe/index.js";
import {
  createRuntimeCatalogCache,
  probeRuntimeModelCatalog,
} from "../dist/probe/model-catalog.js";
import { probePiCatalog } from "../dist/probe/pi-models.js";

const file = new URL("./fixtures/local-cli-agent.mjs", import.meta.url);
const bridge = { serverUrl: "http://127.0.0.1:1", runtimeToken: "fixture", kind: "local" };
const callbacks = { onDelta() {}, onTool() {}, onFileAsset() {} };

async function scratch(t) {
  const root = path.resolve(os.tmpdir());
  const dir = await mkdtemp(path.join(root, "kova-cli-review-"));
  t.after(async () => {
    assert.equal(path.dirname(dir), root);
    assert.ok(path.basename(dir).startsWith("kova-cli-review-"));
    await rm(dir, { recursive: true, force: true, maxRetries: 8 });
  });
  return dir;
}

async function executable(dir, provider) {
  const binaryPath = path.join(dir, provider + ".mjs");
  await copyFile(file, binaryPath);
  return { provider, binaryPath, displayName: provider, version: "fixture" };
}

function turn(cli, dir, args, options = {}, permissionPolicy) {
  return runCliDriver(
    { ...cli, scopeType: "agent_chat", scopeId: "fixture", prompt: "fixture", ...options },
    dir,
    { ...bridge, acpPermissionPolicy: permissionPolicy },
    AbortSignal.timeout(8000),
    callbacks,
    args
  );
}

for (const provider of ["qwen", "cursor", "codebuddy"]) {
  test(`${provider} keeps the original ACP session across model, effort and automatic turns`, async (t) => {
    const dir = await scratch(t);
    const cli = await executable(dir, provider);
    const catalog = await probeRuntimeModelCatalog(cli, dir, "fixture");
    const args = catalog.discoveredAcpArgs;
    const first = await turn(cli, dir, args);
    assert.equal(first.externalSessionId, "kova:acp:fixture-session");
    const second = await turn(cli, dir, args, {
      externalSessionId: first.externalSessionId,
      modelId: "second",
      reasoningEffort: "high",
    });
    assert.match(second.content, /\/second\/high\/resumed$/);
    const third = await turn(cli, dir, args, { externalSessionId: second.externalSessionId });
    assert.match(third.content, /\/resumed$/);
    assert.equal(third.externalSessionId, first.externalSessionId);
    const countNew = async () =>
      ((await readFile(cli.binaryPath + ".acp", "utf8")).match(/^new$/gm) ?? []).length;
    const newSessionsBefore = await countNew();
    const unknown = await turn(cli, dir, args, { externalSessionId: "kova:acp:unknown" });
    // A stale session id must fall back to a fresh session instead of failing the turn forever.
    assert.equal(unknown.error, undefined);
    assert.match(unknown.content, /KOVA_PROTOCOL_FIXTURE/);
    assert.equal(unknown.externalSessionId, "kova:acp:fixture-session");
    assert.equal(await countNew(), newSessionsBefore + 1);
  });
}

test("older stream-json sessions keep their model override and reject unsupported effort", async (t) => {
  const dir = await scratch(t);
  const cli = await executable(dir, "qwen");
  const first = await turn(cli, dir);
  const externalSessionId = first.externalSessionId;
  assert.equal(externalSessionId, "fixture-stream-session");
  const args = ["--experimental-acp"];
  const second = await turn(cli, dir, args, { externalSessionId, modelId: "second" });
  assert.equal(second.externalSessionId, externalSessionId);
  assert.match(second.content, /\/stream\/second$/);
  const effort = await turn(cli, dir, args, { externalSessionId, reasoningEffort: "high" });
  assert.match(effort.error, /不支持调整思考强度/);
  await assert.rejects(readFile(cli.binaryPath + ".acp"), { code: "ENOENT" });
});

test("ACP permissions default to one-shot approval and can be denied explicitly", async (t) => {
  const dir = await scratch(t);
  for (const provider of ["copilot", "qoder"]) {
    const cli = await executable(dir, provider);
    const approved = await turn(cli, dir, undefined, { prompt: "permission" });
    assert.equal(approved.content, "once");
    const denied = await turn(cli, dir, undefined, { prompt: "permission" }, "cancel");
    assert.equal(denied.content, "cancelled");
    const persistent = await turn(cli, dir, undefined, { prompt: "persistent permission" });
    assert.equal(persistent.content, "cancelled");
    const legacy = await turn(cli, dir, undefined, { prompt: "legacy permission" });
    assert.equal(legacy.content, "legacy-once");
  }
});

test("ACP turns close stdin before terminating the CLI so sessions can flush", async (t) => {
  const dir = await scratch(t);
  const cli = await executable(dir, "qwen");
  const first = await turn(cli, dir, ["--experimental-acp"]);
  assert.equal(first.externalSessionId, "kova:acp:fixture-session");
  // The fixture only writes this marker once it observes stdin EOF, i.e. a graceful shutdown.
  assert.match(await readFile(cli.binaryPath + ".acp", "utf8"), /^eof$/m);
});

test("ACP selectors wait for late config options instead of reporting them unsupported", async (t) => {
  const dir = await scratch(t);
  const cli = await executable(dir, "qwen");
  process.env.KOVA_FIXTURE_ACP_OPTIONS_DELAY_MS = "1200";
  t.after(() => {
    delete process.env.KOVA_FIXTURE_ACP_OPTIONS_DELAY_MS;
  });
  const result = await turn(cli, dir, ["--experimental-acp"], {
    modelId: "second",
    reasoningEffort: "high",
  });
  assert.equal(result.error, undefined);
  assert.match(result.content, /\/second\/high$/);
});

test("ACP keeps the CLI model label when the agent ignores a model switch", async (t) => {
  const dir = await scratch(t);
  const cli = await executable(dir, "openclaw");
  const result = await turn(cli, dir, undefined, { modelId: "second" });
  assert.equal(result.error, undefined);
  assert.equal(result.modelLabel, "openclaw");
});

test("Pi and Oh-My-Pi keep independent model effort caches", async (t) => {
  const dir = await scratch(t);
  const pi = await executable(dir, "pi");
  const omp = await executable(dir, "omp");
  for (const cli of [pi, omp, pi, omp]) {
    const catalog = await probePiCatalog(cli.binaryPath, dir, "fixture");
    assert.ok(catalog.models[1].reasoningEfforts.includes("high"));
  }
  for (const { binaryPath } of [pi, omp]) {
    assert.equal(await readFile(binaryPath + ".probes", "utf8"), "alternate\n");
  }
});

test("catalog polls reuse the ACP session probe and invalidate on version change or removal", async (t) => {
  const dir = await scratch(t);
  const cli = await executable(dir, "copilot");
  const cache = createRuntimeCatalogCache(dir, "fixture", () => {});
  const countNew = async () =>
    (await readFile(cli.binaryPath + ".acp", "utf8")).match(/^new$/gm).length;
  await Promise.all([cache.read(cli), cache.read(cli)]);
  await cache.read(cli);
  assert.equal(await countNew(), 1);
  await cache.read({ ...cli, version: "updated" });
  assert.equal(await countNew(), 2);
  cache.retain([]);
  await cache.read(cli);
  assert.equal(await countNew(), 3);
});

test(
  "background effort changes update the cached catalog without another ACP session",
  { timeout: 8000 },
  async (t) => {
    const dir = await scratch(t);
    const cli = await executable(dir, "qwen");
    const update = Promise.withResolvers();
    const cache = createRuntimeCatalogCache(dir, "fixture", update.resolve);
    await cache.read(cli);
    await update.promise;
    const catalog = await cache.read(cli);
    assert.ok(
      catalog.models.find((model) => model.id === "second").reasoningEfforts.includes("ExtraDeep")
    );
    assert.equal((await readFile(cli.binaryPath + ".acp", "utf8")).match(/^new$/gm).length, 2);
  }
);

test("a pending ACP prompt rejects on process exit and later requests fail immediately", async (t) => {
  const dir = await scratch(t);
  const binary = path.join(dir, "exit.mjs");
  await writeFile(binary, 'process.stdin.once("data", () => process.exit(7));\n');
  const rpc = startAcpClient(binary, [], dir);
  t.after(() => rpc.close());
  await assert.rejects(rpc.request("session/prompt", {}, null), /exited \(7\)/);
  await rpc.exited;
  await assert.rejects(rpc.request("session/prompt", {}, null), /exited \(7\)/);
});

test("a timed-out CLI probe stops its child process tree", { timeout: 8000 }, async (t) => {
  const dir = await scratch(t);
  const leader = path.join(dir, "launcher.mjs");
  const leaf = path.join(dir, "grandchild.mjs");
  await writeFile(
    leaf,
    'import {writeFileSync} from "node:fs";\n' +
      'writeFileSync("started", "started"); setTimeout(() => writeFileSync("finished", "finished"), 3000);\n'
  );
  await writeFile(
    leader,
    'import {spawn} from "node:child_process";\n' +
      'spawn(process.execPath, ["grandchild.mjs"], {stdio:"inherit", windowsHide:true});\n'
  );
  assert.equal(await readCliOutput(leader, [], dir, 1500), undefined);
  assert.equal(await readFile(path.join(dir, "started"), "utf8"), "started");
  await delay(2500);
  await assert.rejects(readFile(path.join(dir, "finished")), { code: "ENOENT" });
});

test(
  "Claude and Codex can resolve Windows npm scripts without a native executable",
  { skip: process.platform !== "win32" },
  async (t) => {
    const dir = await scratch(t);
    const bin = path.join(dir, "node_modules", ".bin");
    await mkdir(bin, { recursive: true });
    for (const provider of ["claude", "codex"]) {
      const packageDir = path.join(dir, "node_modules", "fixture-" + provider);
      await mkdir(packageDir);
      await writeFile(path.join(packageDir, "cli.mjs"), 'console.log("9999.0.0");');
      const shim = path.join(bin, provider + ".cmd");
      await writeFile(shim, '@node "%dp0%\\..\\fixture-' + provider + '\\cli.mjs" %*\r\n');
      const name = "KOVA_" + provider.toUpperCase() + "_PATH";
      const previous = process.env[name];
      process.env[name] = shim;
      t.after(() => {
        if (previous === undefined) delete process.env[name];
        else process.env[name] = previous;
      });
    }
    const { clis } = await probeLocalClisDetailed();
    for (const provider of ["claude", "codex"]) {
      assert.match(
        clis.find((cli) => cli.provider === provider).binaryPath,
        /fixture-[a-z]+[\\/]cli\.mjs$/
      );
    }
  }
);

import { appendFileSync } from "node:fs";
import { basename } from "node:path";
import { createInterface } from "node:readline";

const provider = basename(process.argv[1], ".mjs");
const args = process.argv.slice(2);
const readArg = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined);
const send = (message) => process.stdout.write(JSON.stringify(message) + "\n");
const reply = "KOVA_PROTOCOL_FIXTURE";
const effortOptions = [
  { value: "low", name: "Low" },
  { value: "high", name: "High" },
];

if (args.includes("--version")) {
  console.log("9999.0.0");
  process.exit(0);
}
if (args.includes("--help")) {
  if (provider === "qwen") console.log("  --experimental-acp   Start the ACP server");
  else if (provider === "cursor") console.log("  acp [options]   Start the ACP server");
  else if (provider === "zcode")
    console.log("  --acp-transport   Transport for an existing server");
  else console.log("Usage: fixture");
  process.exit(0);
}
if (args[0] === "app-server") {
  const lines = createInterface({ input: process.stdin });
  lines.on("line", (line) => {
    const message = JSON.parse(line);
    if (message.id === undefined) return;
    let result = {};
    if (message.method === "config/read")
      result = { config: { model: "first", model_reasoning_effort: "low" } };
    if (message.method === "model/list") {
      result = {
        data: ["first", "second"].map((model) => ({
          model,
          displayName: model,
          isDefault: model === "first",
          defaultReasoningEffort: "low",
          supportedReasoningEfforts: effortOptions.map(({ value }) => ({ reasoningEffort: value })),
        })),
      };
    }
    send({ id: message.id, result });
  });
} else if (args.includes("--input-format") && provider === "claude") {
  let model = "first";
  const lines = createInterface({ input: process.stdin });
  lines.on("line", (line) => {
    const { request_id, request } = JSON.parse(line);
    let response = {};
    if (request.subtype === "initialize") {
      response.models = ["first", "second"].map((value) => ({
        value,
        displayName: value,
        supportsEffort: true,
        supportedEffortLevels: ["low", "high"],
      }));
    }
    if (request.subtype === "set_model") model = request.model;
    if (request.subtype === "get_settings") response.applied = { model, effort: "low" };
    send({ type: "control_response", response: { subtype: "success", request_id, response } });
  });
} else if (readArg("--mode") === "rpc") {
  if (readArg("--model")) appendFileSync(process.argv[1] + ".probes", "alternate\n");
  const model = (id) => ({ id, name: id, provider: "fixture", reasoning: true });
  const lines = createInterface({ input: process.stdin });
  lines.on("line", (line) => {
    const { id, type } = JSON.parse(line);
    const data =
      type === "get_state"
        ? { model: model(readArg("--model") ?? "first"), thinkingLevel: "low" }
        : type === "get_available_models"
          ? { models: ["first", "second"].map(model) }
          : { levels: ["off", "low", "high"] };
    send({ id, type: "response", success: true, data });
  });
} else if (["acp", "--acp", "--experimental-acp", "stdio"].some((arg) => args.includes(arg))) {
  const sessionId = "fixture-session";
  let model = readArg("--model") ?? "first";
  let effort = readArg("--reasoning-effort") ?? "low";
  const delayed = provider === "cursor";
  const optionsDelayMs = Number(process.env.KOVA_FIXTURE_ACP_OPTIONS_DELAY_MS ?? 0) || 0;
  let resumed = false;
  let waitingForPermission;
  const options = () => [
    ...(provider === "openclaw"
      ? []
      : [
          {
            id: "model",
            category: "model",
            type: "select",
            currentValue: model,
            options: ["first", "second"].map((value) => ({ value, name: value })),
          },
        ]),
    ...(["copilot", "grok"].includes(provider)
      ? []
      : [
          {
            id: "effort",
            category: "thought_level",
            type: "select",
            currentValue: effort,
            options:
              provider === "qwen" && model === "second"
                ? [...effortOptions, { value: "ExtraDeep", name: "Extra deep" }]
                : effortOptions,
          },
        ]),
  ];
  const notify = (update) =>
    send({ jsonrpc: "2.0", method: "session/update", params: { sessionId, update } });
  const lines = createInterface({ input: process.stdin });
  // Only reached when the bridge closes stdin (graceful shutdown) instead of SIGKILLing first.
  process.stdin.once("end", () => {
    try {
      appendFileSync(process.argv[1] + ".acp", "eof\n");
    } catch {
      // Ignore: the parent may already be gone.
    }
  });
  lines.on("line", (line) => {
    const { id, method, params, result } = JSON.parse(line);
    const respond = (result) => send({ jsonrpc: "2.0", id, result });
    if (id === "permission" && waitingForPermission !== undefined) {
      const outcome = result?.outcome;
      notify({
        sessionUpdate: "agent_message_chunk",
        content: { type: "text", text: outcome?.optionId ?? outcome?.outcome ?? "missing outcome" },
      });
      send({ jsonrpc: "2.0", id: waitingForPermission, result: { stopReason: "end_turn" } });
      return;
    }
    if (method === "initialize") {
      appendFileSync(process.argv[1] + ".acp", "initialize\n");
      return respond({
        protocolVersion: 1,
        agentCapabilities: { sessionCapabilities: { resume: {} } },
      });
    }
    if (method === "session/new") {
      appendFileSync(process.argv[1] + ".acp", "new\n");
      if (delayed || optionsDelayMs > 0) {
        respond({ sessionId });
        const publishOptions = () =>
          notify({ sessionUpdate: "config_option_update", configOptions: options() });
        if (optionsDelayMs > 0) setTimeout(publishOptions, optionsDelayMs);
        else publishOptions();
      } else {
        respond({ sessionId, configOptions: options() });
      }
      return;
    }
    if (method === "session/resume" && params.sessionId === sessionId) {
      resumed = true;
      appendFileSync(process.argv[1] + ".acp", "resume\n");
      return respond({ sessionId, configOptions: options() });
    }
    if (method === "session/set_config_option") {
      if (params.configId === "model") model = params.value;
      if (params.configId === "effort") effort = params.value;
      return respond({ configOptions: options() });
    }
    if (method === "session/prompt") {
      const prompt = params.prompt[0]?.text;
      if (
        prompt === "permission" ||
        prompt === "persistent permission" ||
        prompt === "legacy permission"
      ) {
        waitingForPermission = id;
        send({
          jsonrpc: "2.0",
          id: "permission",
          method: "session/request_permission",
          params: {
            sessionId,
            options: [
              { optionId: "persist", kind: "allow_always", name: "Allow always" },
              ...(prompt === "permission"
                ? [{ optionId: "once", kind: "allow_once", name: "Allow once" }]
                : []),
              ...(prompt === "legacy permission"
                ? [{ id: "legacy-once", kind: "allow", name: "Allow" }]
                : []),
            ],
          },
        });
        return;
      }
      notify({
        sessionUpdate: "agent_message_chunk",
        content: {
          type: "text",
          text: reply + "/" + model + "/" + effort + (resumed ? "/resumed" : ""),
        },
      });
      return respond({ stopReason: "end_turn" });
    }
    send({ jsonrpc: "2.0", id, error: { code: -32601, message: "Unsupported fixture method" } });
  });
} else if (provider === "agy") {
  send({ event: "result", result: { status: "SUCCESS", response: reply } });
} else if (provider === "codex") {
  send({
    type: "item.completed",
    item: {
      type: "agent_message",
      text:
        reply +
        "/" +
        readArg("-m") +
        "/" +
        args.find((arg) => arg.startsWith("model_reasoning_effort=")),
    },
  });
} else if (readArg("--mode") === "json") {
  if (
    provider === "omp" &&
    (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(readArg("--session-id")) ||
      args.includes("--no-mcp"))
  ) {
    console.error("Expected a native OMP invocation");
    process.exit(1);
  }
  send({
    type: "message_end",
    message: {
      role: "assistant",
      content: [
        { type: "text", text: reply + "/" + readArg("--model") + "/" + readArg("--thinking") },
      ],
    },
  });
} else {
  const resumeSession = readArg("--resume");
  send({
    type: "result",
    subtype: "success",
    session_id: resumeSession ?? "fixture-stream-session",
    result:
      provider === "claude"
        ? reply + "/" + readArg("--model") + "/" + readArg("--effort")
        : reply + "/stream/" + (readArg("--model") ?? "default"),
  });
}

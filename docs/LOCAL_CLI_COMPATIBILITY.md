# 本地 CLI 兼容性验收

基线为上游 `main` 的 `3ba3152`。实测平台为 Windows x64。表中的「账户实测」使用本机已有登录，「回环实测」使用厂商的真实 CLI 和 `127.0.0.1` 上的测试模型服务。模拟回归单独记录，厂商服务的生产行为以账号、版本和本机配置为准。共 14 款使用真实 CLI 跑通聊天，含 4 款账户实测和 10 款回环实测。

## 31 款逐项结果

| CLI                | 识别实测                        | 聊天实测                          | 模型选择                                                                | 思考档位                                                                             |
| ------------------ | ------------------------------- | --------------------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| Antigravity CLI    | 未探测到                        | 未实测                            | 未实测                                                                  | 未实测                                                                               |
| Claude Code        | 2.1.337                         | 账户实测通过                      | 从 `/model` 对应的 CLI 接口读到 6 条，按实际模型合并为 4 款。切换已验证 | GLM Coding Plan 显示低、高、最高。低档已执行                                         |
| CodeBuddy Code     | 2.190.0                         | 账户实测通过                      | 22 条。`hy4flash-free` 与 `hy4flash` 分别显示免费版、普通版             | 按模型读取。免费版实测确认高档，`enabled` 显示为自动                                 |
| CodeArts           | 未探测到                        | 未实测                            | 未实测                                                                  | 未实测                                                                               |
| Codex CLI          | 0.172.0                         | 账户实测通过                      | 8 款。从 app-server 读取当前目录配置和模型目录                          | 每款读取 `supportedReasoningEfforts`。本机 Terra 含 Ultra，Luna 不含。Sol 低档已执行 |
| GitHub Copilot CLI | 1.0.123，临时官方安装           | 回环实测通过                      | 2 款测试模型及 CLI 的 Auto。切换已验证                                  | 此配置未上报 ACP 思考选项，隐藏档位                                                  |
| Cursor Agent       | 未探测到                        | 未实测                            | 未实测                                                                  | 未实测                                                                               |
| DeepSeek Harness   | 0.2.2-rc.5，临时官方安装        | 回环实测通过                      | 官方 ACP 上报 3 条，切到 `deepseek-flash` 已验证                        | 关闭、低、高、最高。回环 Messages 请求确认 `low`                                     |
| DevEco Code        | 未探测到                        | 未实测                            | 未实测                                                                  | 未实测                                                                               |
| Grok Build         | 1.0.106，临时官方安装           | 回环实测通过                      | 实测上报 3 条，原生 ACP 已切换至第二款测试模型                          | 此 ACP 会话未上报思考选项，隐藏档位                                                  |
| Hermes Agent       | 未探测到                        | 未实测                            | 未实测                                                                  | 未实测                                                                               |
| Kimi CLI           | 2.9.1，临时官方安装             | 回环实测通过                      | 2 款测试模型。切换已验证                                                | 原生开／关，开启已执行，探测未改变本机默认值                                         |
| Kiro CLI           | 未探测到                        | 未实测                            | 未实测                                                                  | 未实测                                                                               |
| MiniMax Code       | 0.8.5，临时官方安装             | 回环实测通过                      | ACP 有模型及其思考变体，切换到第二款测试模型已验证                      | ACP 未单独上报档位。`#thinking` 等保留在模型列表                                     |
| Muse Code          | 未探测到                        | 未实测                            | 未实测                                                                  | 未实测                                                                               |
| ZCode              | 未探测到                        | 未实测                            | 未实测                                                                  | 未实测                                                                               |
| OpenClaw           | 2026.12.5，临时官方安装         | 官方 Gateway 经 Kova 回环聊天通过 | 原生 ACP 未上报模型目录                                                 | 上报会话级档位。Kova 发出的高档已在回环请求里确认，隔离 Web 转发通过                 |
| OpenCode           | 1.19.6，临时官方安装            | 回环实测通过                      | 2 款测试模型。切换已验证                                                | 读取各模型档位。高档已执行，回环 HTTP 请求确认 `high`                                |
| Pi CLI             | 1.8.0，临时官方安装             | 回环实测通过                      | 2 款测试模型。切换已验证                                                | Pi RPC 读取档位。高档已执行，回环 HTTP 请求确认 `high`                               |
| Oh-My-Pi           | 19.4.9，临时官方 Windows 独立版 | 回环实测通过                      | 2 款测试模型，切换已验证                                                | 高档已执行，回环 HTTP 确认 `high`。桥接已适配原生 UUID 和启动参数                    |
| Qoder CLI          | 1.1.108                         | 账户实测通过                      | 40 条。切换至 GLM-5.4 已验证                                            | 30 条模型上报档位。GLM-5.4 低档已执行，Auto 不显示档位                               |
| Qoder CN CLI       | 未探测到                        | 未实测                            | 未实测                                                                  | 未实测                                                                               |
| Qwen Code          | 0.29.7，临时官方安装            | 回环实测通过                      | 2 款测试模型。切换已验证                                                | 当前模型分别读取。CLI 确认了 `high`，测试模型的 HTTP 请求未携带 `reasoning_effort`   |
| QwenPaw            | 未探测到                        | 未实测                            | 未实测                                                                  | 未实测                                                                               |
| Amp                | 未探测到                        | 未实测                            | 未实测                                                                  | 未实测                                                                               |
| Factory Droid      | 未探测到                        | 未实测                            | 未实测                                                                  | 未实测                                                                               |
| Reasonix           | 未探测到                        | 未实测                            | 未实测                                                                  | 未实测                                                                               |
| TRAE CLI           | 未探测到                        | 未实测                            | 未实测                                                                  | 未实测                                                                               |
| Dim                | 未探测到                        | 未实测                            | 未实测                                                                  | 未实测                                                                               |
| Devin CLI          | 未探测到                        | 未实测                            | 未实测                                                                  | 未实测                                                                               |
| ZeroClaw           | 未探测到                        | 未实测                            | 未实测                                                                  | 未实测                                                                               |

## 选择器规则

- 优先读取 CLI 自己上报的模型、默认值和当前模型的思考选项。已有的 Codex app-server、Claude Code 控制消息和 Pi RPC 继续使用各自的接口。ACP 客户端使用标准会话选项，包括异步通知。
- 对没有声明 ACP 启动参数的 CLI，检测帮助里明确公布的 stdio 入口，并验证是否能建立 ACP 会话。仅有版本输出的 CLI 可以显示已识别。只有成功读到模型选项时才显示模型列表。
- 思考档位按所选模型显示。只上报会话档位的 CLI 仅显示思考控件。切换模型时校验已选档位，当前模型不支持时回到自动。自动把档位留给本机 CLI，已确认的分级默认值才显示为「自动 · 高」等。开／关保持为开关选项。
- 配置选择仅针对当前会话或本次启动。目录探测无需发送推理请求。
- 同时支持 ACP 和 stream-json 的 CLI 会在新会话开始时确定协议。已经使用 stream-json 的会话仍可使用原有的模型参数，调整 ACP 思考档位需要新建会话。
- `session/resume` / `session/load` 失败（CLI 升级、会话过期、换机）时自动新建会话，并把新会话 ID 回写控制面，不会把该会话卡死。
- 桥接默认自动批准 ACP 工具授权请求中的**单次**授权，保持 headless 开箱可用。需要完全拒绝时，在启动桥接前设置 `KOVA_ACP_PERMISSION_POLICY=cancel`。永久授权（`allow_always`）在任何策略下都不会被自动选中。
- 桥接分开探测 CLI 版本与模型目录。模型目录缓存十分钟，二进制路径或版本变化会立即重新探测，已完成的后台档位更新会直接上报。

## 模拟回归与并发验证

- 31 个登记项全部经过模拟识别。27 条聊天驱动已模拟执行，其中 23 条覆盖模型选择，22 条覆盖档位选择。
- CodeArts、DevEco Code、Muse Code、ZCode 的模拟场景只提供可执行文件和版本。用例确认在缺少可用协议入口时不出现虚假模型目录。
- 隔离 Web 环境以 7 种模拟运行时跑通 35 个并发请求的提交、排队、领取和回传。额外覆盖群聊提及、房间线程、任务会话、默认档位、过期模型、不支持的档位，以及只有会话档位时的上报、持久化、转发和清除。

## 复测命令

```powershell
pnpm run cli:build
node --test packages/runtime/test/local-cli-capabilities.test.mjs
node --test packages/runtime/test/local-cli-review.test.mjs
pnpm run cli probe --capabilities --cwd "."
```

`probe --capabilities` 输出当前电脑的 31 款识别状态、ACP 会话探测结果和模型目录。`driver-present` 表示已登记执行驱动。实际聊天和模型变更需要发送一轮消息验证。

启动此检出的 Web 服务前，先对它使用的数据库执行 `pnpm run db:push`，同步模型目录和会话档位字段。

相关协议和配置文档见 [Kimi ACP](https://www.kimi.com/code/docs/en/kimi-code-cli/reference/kimi-acp.html)、[OpenCode ACP](https://opencode.ai/docs/cli/acp)、[Qwen 模型配置](https://qwenlm.github.io/qwen-code-docs/en/users/configuration/model-providers/)、[Copilot ACP](https://docs.github.com/en/copilot/reference/copilot-cli-reference/acp-server)、[MiniMax Code](https://github.com/MiniMax-AI/minimax-code)、[Grok 自定义模型](https://github.com/xai-org/grok-build/blob/main/crates/codegen/xai-grok-pager/docs/user-guide/11-custom-models.md)、[OpenClaw ACP](https://docs.openclaw.ai/cli/acp) 和 [DeepSeek Harness ACP](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/acp/acp/README.md)。

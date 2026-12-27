# d-effort

<p align="center"><a href="./README.md">English</a> | <strong>中文</strong></p>

<p align="center"><strong>按当前模型能力自动选择推理档位</strong><br><sub>四档任务判定 · 模型能力映射 · Magpie 请求不重复判档</sub></p>

<p align="center"><code>pi install npm:@duanz/pi-d-effort</code></p>

## 安装与接入

```sh
pi install npm:@duanz/pi-d-effort
```

扩展直接调用 Pi 内置的 `ctx.modelRegistry.classify()` 和决策模型目录。用 `D_EFFORT_CLASSIFIER=provider/modelId` 选择决策模型，例如已配置并授权的 `typesafe/jev-latest` 或 `openrouter/typesafe/jev-1.14`。否则可设置 `D_EFFORT_URL`，使用已有的 SystemOne 兼容服务（接收 `state`、`questions`，返回 0–3 的 `answers.effort.score`）。

```sh
D_EFFORT_CLASSIFIER=typesafe/jev-latest pi
```

不需要另外安装常驻服务。只有已经运行兼容桥接服务时才设置 `D_EFFORT_URL`。

## 模型适配

扩展读取当前模型声明的 `thinkingLevelMap`，只在值非 `null` 的档位中映射判档结果；DeepSeek 的 `max` 等服务商差异会保留下来。模型没有声明档位映射时，使用 Pi 通用 `low / medium / high / max` 档。模型不支持推理时跳过。

需要为某个模型细调时，用 `D_EFFORT_MODEL_MAP` 配置四个判档结果（0、1、2、3）分别对应的 Pi 档位。键支持 `provider/modelId`、provider ID 或 `*`；目标模型不支持配置的档位时，会落到最近的可用档位。

```sh
D_EFFORT_MODEL_MAP='{"openai/gpt-5.1":["low","medium","high","high"],"deepseek/example":["low","high","high","max"]}' pi
```

## 与 Magpie 配合

当 Pi 的模型 provider 是 `magpie` 时，扩展不判档，由 Magpie 的 `effort=auto` 唯一决策。同一个路由组给 Claude Code、OpenCode 等其他 Agent 使用时，`effort=auto` 行为不变。若 Magpie 被配置在其他 provider ID 下，可将该 ID 加进 `D_EFFORT_MAGPIE_PROVIDERS`（逗号分隔）。

Magpie 的 `decide=` 外接服务是共享分类器的接入点。Magpie 没有注册自定义 `decide` 分类器的插件接口；Gateway Middleware 也不是分类器扩展点。

每条 assistant 消息结束后，扩展读取 Magpie 的路由日志（`~/.config/magpie/routing/<YYYY-MM-DD>.jsonl`）显示网关的判档结果：`Magpie · high · tier 2`（tier 是分类器的 0–3 分），网关没判档、按 Pi 请求档位直通时显示 `Magpie · 直通 max`，没匹配到记录时保持 `Magpie · gateway decides`。路由日志不在默认位置时用 `MAGPIE_ROUTING_DIR` 指定。

## 命令和设置

- `/effort`：查看自动状态和当前档位
- `/effort off`：本会话停用自动档位
- `/effort auto`：重新开启自动档位
- `D_EFFORT_TIMEOUT_MS`：判档请求超时，默认 1800 毫秒
- `D_EFFORT_CLASSIFIER`：决策模型 `provider/modelId`（未设置 `D_EFFORT_URL` 时需要）
- `D_EFFORT_URL`：可选的 SystemOne 兼容服务地址
- `D_EFFORT_MAGPIE_PROVIDERS`：由 Magpie 自己判档的 provider ID，默认 `magpie`
- `D_EFFORT_MODEL_MAP`：按模型自定义四档映射
- `MAGPIE_ROUTING_DIR`：Magpie 路由日志目录，默认 `~/.config/magpie/routing`

判档服务超时、报错或响应无效时，保持当前档位，不会静默降档。

## 许可

MIT © DuanZ

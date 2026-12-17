# D-Effort for Magpie

<p align="center"><a href="./README.md">English</a> | <strong>中文</strong></p>

这是一个真正的 Magpie System One 分类器 Provider Plugin：注册 `d-effort/router`，把 Magpie 发来的 `/systemone` 分类请求转发到共享判档桥 `http://127.0.0.1:18998/bridge`。

## 安装

```sh
magpie plugin add ./plugins/d-effort-magpie
magpie plugin login d-effort
```

发布到 npm 后也可安装：

```sh
magpie plugin add npm:@duanz/magpie-d-effort
```

Magpie 所在机器需要运行分类器桥。桥默认按硅基流动 SemIf → OpenRouter → 本地 Decima 顺序判档；上游配置见 `classifier-bridge.py`。设置 Magpie 进程环境变量 `D_EFFORT_BRIDGE_URL` 可换用其他桥地址。

把路由组的 classifier 设为 `d-effort/router` 并开启 `effort=auto`：

```sh
magpie group set 1214-dev classifier=d-effort/router
```

路由组对每个客户端共用同一套判档（Pi、Claude Code、OpenCode 等）。Pi 的 `@duanz/pi-d-effort` 扩展发现 provider 是 `magpie` 后会让位给 Magpie，避免重复判档；其他 Agent 继续使用 Magpie 的判档。

## Magpie 插件接口证据

Magpie Provider Plugin API 支持 `decide: true`，并将 `decides: true` 的模型注册为 System One 决策模型。插件宿主会把 `/systemone` 请求发到该 provider plugin 自己的 fetch。这个实现是 Provider Plugin，不是 Gateway Middleware。

## 分类器桥

包内含分类器桥和仅依赖 Python 标准库的性质测试。运行：

```sh
python3 classifier-bridge.py
```

默认只监听本机 `127.0.0.1:18998`。凭据通过环境变量或文档提到的本地密钥文件读取。不要将无鉴权的桥绑定到公网地址。

运行测试：

```sh
python3 -m unittest tests/test_classifier_bridge.py
```

## 许可

MIT © DuanZ

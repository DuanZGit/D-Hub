# D-Effort for Magpie

<p align="center"><a href="./README.md">English</a> | <strong>中文</strong></p>

这是一个 Magpie System One 分类器 Provider Plugin：注册 `d-effort/router`，把 Magpie 发来的 `/systemone` 分类请求转发到共享判档桥——本机有桥就发 `http://127.0.0.1:18998`，没有就找 UG 上的局域网桥 `http://192.168.5.242:18998`。

## 安装

```sh
magpie plugin add ./plugins/d-effort-magpie
magpie plugin login d-effort
```

或从 npm 安装：

```sh
magpie plugin add npm:@duanz/magpie-d-effort
```

一份桥可以供多台机器用：不跑桥的机器只装插件、登录即可，插件会自己找到局域网里的桥。在 Magpie 进程环境设 `D_EFFORT_BRIDGE_BASE`（如 `http://192.168.5.242:18998`）可以钉死桥地址，不走探测。桥默认按硅基流动 SemIf → OpenRouter → 本地 Decima 顺序判档；上游配置见 `classifier-bridge.py`。

把路由组的 classifier 设为 `d-effort/router` 并开启 `effort=auto`：

```sh
magpie group set 1214-dev classifier=d-effort/router
```

路由组对每个客户端共用同一套判档（Pi、Claude Code、OpenCode 等）。Pi 的 `@duanz/pi-d-effort` 扩展发现 provider 是 `magpie` 后会让位给 Magpie，避免重复判档。

## 插件接口

Magpie Provider Plugin API 支持 `decide: true`，并将 `decides: true` 的模型注册为 System One 决策模型。插件宿主会把 `/systemone` 请求发到该 provider plugin 自己的 fetch。本插件是 Provider Plugin，不是 Gateway Middleware。

## 分类器桥

包内含分类器桥和仅依赖 Python 标准库的性质测试。运行：

```sh
python3 classifier-bridge.py
```

默认只监听本机 `127.0.0.1:18998`。要供其他机器调用，把 `CLASSIFIER_BRIDGE_BIND` 设为可达地址（如 `0.0.0.0`），同时用 `CLASSIFIER_BRIDGE_ALLOW` 给出逗号分隔的 IP/CIDR 白名单（`127.0.0.1/32,192.168.5.0/24,10.7.0.0/24`）。非回环绑定不带白名单会拒绝启动，白名单外的来源收 403。请求本身没有鉴权，绑到可信网络内为止。上游凭据从桥的环境变量或密钥文件读取；变量名和默认路径见 `classifier-bridge.py`。不要将无鉴权的桥绑定到公网地址。

运行测试：

```sh
python3 -m unittest tests/test_classifier_bridge.py
```

## 许可

MIT © DuanZ

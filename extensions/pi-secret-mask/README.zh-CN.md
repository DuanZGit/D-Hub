# pi-secret-mask（中文副本）

<p align="center"><strong>中文</strong> | <a href="./README.md">English</a></p>

<p align="center"><strong>密钥在到达模型之前先遮蔽</strong><br><sub>模型只见占位符 · bash/write 还原真值 · 输出再遮回去 · 中文文案 fork</sub></p>

<p align="center">
<a href="https://www.npmjs.com/package/@duanz/pi-secret-mask"><img src="https://img.shields.io/npm/v/@duanz%2Fpi-secret-mask.svg?style=flat-square" alt="npm"></a>
<a href="https://github.com/DuanZGit/D-Hub"><img src="https://img.shields.io/badge/GitHub-DuanZGit%2FD--Hub-181717?style=flat-square&logo=github" alt="GitHub"></a>
<img src="https://img.shields.io/badge/pi-extension-34d399?style=flat-square" alt="pi extension">
</p>

<p align="center"><code>pi install npm:@duanz/pi-secret-mask</code></p>

上游 [`pi-secret-mask`](https://www.npmjs.com/package/pi-secret-mask)（MIT，作者 Ayagikei）的中文 fork：
用户可见文案与注入给模型的 `AGENT_GUIDANCE` 翻成中文，另加一处本地补丁——在 `tool_result` 阶段
把 `tool_call` 还原过的输入重新遮蔽，避免后续 handler（context-mode）看到真值。

## 数据位置

- `~/.pi/agent/pi-secret-mask/config.json` —— 配置（新路径不存在时回退读旧的
  `~/.pi/agent/extensions/pi-secret-mask/config.json`）
- `~/.pi/agent/pi-secret-mask/secrets.json` —— `/mask-secret` 登记的密钥

## 跟进上游

`bash sync-cn.sh [版本]` 拉上游 tarball，覆盖 `src/` 与 `extensions/`，再重放 `cn-patch.py`；
上游改过的文案会被列出来，需要人工确认后在 `cn-patch.py` 里更新对应那对。

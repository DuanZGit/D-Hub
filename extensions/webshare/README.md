# webshare

<p align="center"><a href="./README.en.md">English</a> | <strong>中文</strong></p>

<p align="center"><img src="https://raw.githubusercontent.com/DuanZGit/D-Hub/master/docs/covers/webshare.png" alt="webshare cover" width="880"></p>

<p align="center"><strong>把当前会话或任意文件，变成公网临时链接</strong><br><sub>自建域名 · 不限大小 · 会话转可读 HTML</sub></p>

<p align="center">
<a href="https://www.npmjs.com/package/@duanz/pi-webshare"><img src="https://img.shields.io/npm/v/@duanz%2Fpi-webshare.svg?style=flat-square" alt="npm"></a>
<a href="https://github.com/DuanZGit/D-Hub/blob/master/LICENSE"><img src="https://img.shields.io/npm/l/@duanz%2Fpi-webshare.svg?style=flat-square" alt="license"></a>
<a href="https://github.com/DuanZGit/D-Hub"><img src="https://img.shields.io/badge/GitHub-DuanZGit%2FD--Hub-181717?style=flat-square&logo=github" alt="GitHub"></a>
<img src="https://img.shields.io/badge/pi-extension-34d399?style=flat-square" alt="pi extension">
</p>

<p align="center">
<code>pi install npm:@duanz/pi-webshare</code>
</p>

## 它解决什么

内置的 `/share` 走 GitHub gist / Radius，本机没装 `gh` CLI 就用不了；分享大文件也不稳。

webshare 走自建的 `share.duanz.xin`：不限文件大小，会话 JSONL 会转成一份可读的深色 HTML（工具调用可以展开），图片 / PDF / 压缩包原样分享。

## 用法

```
/webshare                 # 分享当前会话（JSONL → 可读 HTML，工具调用可展开）
/webshare <文件路径>      # 原样分享任意文件（图片/PDF/压缩包等）
/webshare --list          # 列出所有还没删的分享
/webshare --rm <token>    # 删掉某个分享（token 或完整链接都行）
```

`/pshare` 是同名别名。

## 依赖

- 本机已装好 `~/.pi/agent/bin/share` 脚本
- `share.duanz.xin` 的公网入口已配置

## 限制

- 分享链接谁拿到都能看，删掉才失效（`--rm`）
- 分享内容不经过 npm / GitHub，全部落在自建服务上

## License

MIT © DuanZ

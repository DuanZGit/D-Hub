# webshare

<p align="center"><a href="./README.zh-CN.md">中文</a> | <strong>English</strong></p>

<p align="center"><img src="https://raw.githubusercontent.com/DuanZGit/D-Hub/master/docs/covers/webshare.png" alt="webshare cover" width="880"></p>

<p align="center"><strong>Turn the current session or any file into a public temporary link</strong><br><sub>Self-hosted domain · no size limit · session rendered as readable HTML</sub></p>

<p align="center">
<a href="https://www.npmjs.com/package/@duanz/pi-webshare"><img src="https://img.shields.io/npm/v/@duanz%2Fpi-webshare.svg?style=flat-square" alt="npm"></a>
<a href="https://github.com/DuanZGit/D-Hub/blob/master/LICENSE"><img src="https://img.shields.io/npm/l/@duanz%2Fpi-webshare.svg?style=flat-square" alt="license"></a>
<a href="https://github.com/DuanZGit/D-Hub"><img src="https://img.shields.io/badge/GitHub-DuanZGit%2FD--Hub-181717?style=flat-square&logo=github" alt="GitHub"></a>
<img src="https://img.shields.io/badge/pi-extension-34d399?style=flat-square" alt="pi extension">
</p>

<p align="center">
<code>pi install npm:@duanz/pi-webshare</code>
</p>

## Why

The built-in `/share` goes through a GitHub gist / Radius and is unusable without `gh` CLI, and it struggles with large files.

webshare uses a self-hosted `share.duanz.xin`: no file-size limit, and a session JSONL is rendered as readable dark HTML (tool calls can be expanded). Images, PDFs and archives are shared as-is.

## Usage

```
/webshare                 # share the current session (JSONL → readable HTML, collapsible tool calls)
/webshare <path>          # share any file as-is (images, PDFs, archives)
/webshare --list          # list live shares
/webshare --rm <token>    # remove a share (token or full URL)
```

`/pshare` is an alias.

## Requirements

- `~/.pi/agent/bin/share` installed locally
- The public entry for `share.duanz.xin` configured

## Limits

- Anyone holding the link can read the share; it stays alive until removed (`--rm`)
- Nothing goes through npm / GitHub — everything lands on the self-hosted service

## License

MIT © DuanZ

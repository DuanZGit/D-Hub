# d-deck（决策台）

把需要用户拍板的选择生成一个单文件交互式 HTML 决策台：卡片、选项、背景、代价、推荐项和一键复制的回传提示词。

## 安装

```bash
pi install npm:@duanz/pi-d-deck
```

扩展注册 `d_deck` 工具：模型只传结构化卡片数据，HTML 由代码用内置渲染器（`assets/deck.py` + `assets/decision-deck-template.html`）生成。

默认输出到 `<cwd>/docs/<标题>.html`（也可传 `output`），同目录留一份 `.deck.md` 简写稿。

灵活输入：页面级 `hero` / `record`，卡级 `compare` 表 / `subItems` / `image` / `gallery` / `links` / `macros` / `hideOther` / `hideIgnore` / `rawLines`；结构化字段不够用时把整篇 `deck.py` 简写稿放进 `rawSpec` 直通，模板的样式、交互和复制提示词照常生效。

没有扩展的宿主可用 `skills/d-deck/` 独立技能版。

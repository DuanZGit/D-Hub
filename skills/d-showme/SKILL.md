---
name: d-showme
description: >-
  解释形态阶梯 + 一页纸排版 + 文档阅读页：让「解释」不要停在 markdown 段落，按内容的形状往上选一档 ——
  受控语言重写 → 图 → 可交互 HTML 页 → 自播放讲解页（打开自己演，替代讲解视频）。
  Use when 用户说「解释/讲一下/讲清楚/帮我理解/我看不懂/说人话/为什么/怎么运作」，
  或丢来一篇文章、链接、PDF、报错要求「阅读理解」；
  也用于内容本身有形状的时候：展示信息、汇报、梳理、总结、方案、流程、机制、架构、依赖、时序、对比、多方案、长清单。
  用户说「简短说 / 一句话 / 别画」时停在 L0。
upstream:
  repo: https://github.com/humanlayer/skills
  path: plugins/show-me/skills/show-me
  pin: 653b641
borrowed:
  - answer-me-with-html
  - pdf-to-interactive-web

---

# Explain Up

解释有个**形态阶梯**：默认谁都会停在最低一档（markdown 段落），这个技能负责**按内容的形状往上选一档**。
最高的那一档（自播放讲解页）是 Karpathy 说的「讲解视频」的落地替代 —— 拿到时间维度，不碰 ffmpeg 和 TTS。

## 阶梯

停在**第一档装得下的地方**。多挂一档是负担，不是本事。

| 档 | 形态 | 什么时候停在这 |
|---|---|---|
| L0 | 段落 | 一段话能说完 → **只在对话里** |
| L1 | 受控语言 | 内容是一条线，但用户说「看不懂 / 说人话」 → 只在对话里 |
| L2 | 图 | ≥3 个相连部分：流程、层级、依赖、时序、状态 → 对话内图或 `.svg` |
| L3 | 交互页 | 要反复查、对照：4+ 行表格、多方案、长清单 → 单个 `.html` |
| L4 | 自播放讲解页（视频式） | 从零讲清一个机制**怎么运转**：≥5 个阶段且有先后 → 单个 `.html`，画面 + 大字幕，打开自己演 |

**判到 L3/L4，产出就是 `.html` 文件**，对话里只给结论和路径。用户要的是能一口气看完的东西，不是在聊天框里读长表格。

L4 走视频式 PPT：一屏 = 一个画面（内联 SVG / HTML）+ 一句大字幕（≤26 字，按标点逐句显影）+ 可折叠详情抽屉，顶部每幕一格进度，默认浅色纸墨主题，不做朗读。旧 `{title, body, note}` 格式仍兼容（title 当字幕，body 内联在字幕下）。

## 什么时候才升（含刹车）

升之前两道都得过：

1. **用户要的是理解，不是答案** —— 「解释 / 讲清楚 / 帮我理解 / 怎么运作 / 为什么 / 阅读理解」
2. **内容确实有形状** —— 拿掉形态只剩一串并列事实的不算

L0→L1 只要第 1 条；L2 起两条都要。刹车：

- **排错现场不升**：用户在等结论、手上有报错时停在 L0/L1。
- **说过一次「别画」**，本次会话不再升到 L2 以上。
- **升级 ≠ 加长**：L4 场景 5–9 个，超了拆两页；一屏一个意思，塞满就没人重读。
- L2 起仍要守 `diagram` 自己的绘图纪律（该画才画，一个事实不成图）。

### L3/L4 的门：自己判，不要回头问

升到 L3/L4 前，在心里过三件事：**讲给谁、他读完该带走的那一个洞察、先讲什么后讲什么**。
这三件事从用户给的上下文里基本都能推出来。

**默认直接做完给成品** —— 不要停下来问「要不要做成 HTML」「要不要我加个演示」。用户要的是打开就能看的东西，不是问卷。

*只有一种情况该问：用户只丢了一个词或一句话，连主题边界都判不了（没给材料，也没说想懂什么）。*

*判据：能说出「读者会用哪句话转述」。说不出来就自己先定一个，写在页面第一句里 —— 定错了改一句，比问一轮便宜。*

**第一屏就是最核心的那一屏。** 不是「先做个雏形给人看」，而是成品的第一屏必须自己站得住；后面的段落再逐层展开。

## 先定视觉世界（L3/L4）

开写 HTML 前先做一次短设计计划，别边写边找风格：

1. **提取内容信号**：这份东西是什么领域、用什么工具或材料、读者读完要做什么、情绪温度如何？写 3–5 个词。
2. **给 2–3 个方向**：每个方向用四个 token 表达——`Color`（4–6 个命名 hex，每个有语义用途）、`Type`（display / body / mono 三个角色）、`Layout`（一句话概念 + 手绘草图）、`Signature`（这页唯一会被记住的元素）。至少一个方向和另一个明暗相反。
3. **过「换报告测试」**：把方向套到完全不同主题的报告上，如果几乎不用改就是太通用，返工。选定后写清为什么是它、其他方向为什么落选。

**首屏即论点**：第一屏先给读者该带走的那句话、那个机制或那张核心图；不要用「大标题 + 副标题 + 装饰图」占掉一屏。**一处记忆点**：至少有一个来自主题领域的构图、图表或版面机制，截图发出去别人能认出这是这份报告。

案例与可复用模式见 [`references/editorial-design.md`](references/editorial-design.md)。

## 步骤

0. **定视觉世界**（仅 L3/L4）—— 先过上面的三问，再动 HTML。
1. **判形** —— 这东西是线、是网、还是过程？*判据：能说出停在哪档、以及为什么不再上一档。*
2. **文字先行** —— 不管升到哪档，对话里先给结论；L1 就地把话重写干净。*判据：只看对话就拿到答案，文件是加分项。*
3. **按档产出** —— 见下两节。*判据：产出自包含（无外链 / CDN / 网络字体），拔网线也正常。*
4. **交付** —— 绝对路径 + 打开方式 + 一句「怎么用」。*判据：用户不问「文件在哪、怎么看」。*
5. **不要用问题结尾** —— 交付完就结束，不要附「要不要我再做成 X」。想做什么就顺手做进同一份文件里。

## 展示台：先找现成的骨架

L3/L4 的产出不必每次从零搭。这几套骨架覆盖了绝大多数「把结果摆给人看」的场合，**能套就套，套不上再自己写**。

**先路由，再动手。** 拿不准该用哪一个，跑一句：

```bash
node scripts/route.mjs "<你要讲的内容，一句话>"     # 1 个推荐 + 2 个备选，附理由
```

它是本地关键词打分，不联网。完整判定顺序、四类展示台为什么互不重叠、以及「选错比不选更贵」的反例，
在 [`templates/ROUTING.md`](templates/ROUTING.md)。**脚本只给候选，形状由你拍板。**

| 内容形状 | 骨架 | 关键交互 |
|---|---|---|
| 要用户勾选 / 复制指令 | `~/.pi/agent/templates/decision-deck-template.html` 决策台 | 卡片多选 + 实时拼提示词 |
| 已定结论的排名 / 倍数 / 占比 | `templates/showcase-board.html` 方块榜 | 方块数即数值 + 基准虚线 |
| 实测 / 调研报告：结论 + 多指标对比 | `templates/showcase-report.html` 报告台 | 首屏结论 + 可切换指标对比条 + 可排序明细表 |
| 有因果或时间顺序 | `templates/showcase-narrative.html` 叙事 | 时间轴播放 + 每幕重放动画 |
| 有参数可调、结果跟着变 | `templates/showcase-dashboard.html` 仪表盘 | 滑杆 → 实时重算 |
| 谁连着谁，且节点细节多 | `templates/showcase-topology.html` 拓扑 | 点节点出详情 + 请求沿链走 |
| 讲法骨架 · 参数清单 / 产品说明 | `templates/skeleton-tech.html` 终端仪表盘 | 状态条 + 编号导轨 + 栅格卡 |
| 讲法骨架 · 概念疏解 / 观点短文 | `templates/skeleton-ink.html` 书页 | 竖排书脊 + 正文缩进 |
| 讲法骨架 · 视觉冲击型介绍 / 报告 | `templates/skeleton-mag.html` 杂志封面 | 首字下沉 + 三栏 + 色块 |
| 讲法骨架 · 情绪 / 留白 / 一句话观点 | `templates/skeleton-zen.html` 留白卷 | 窄栏 + 大间距 + 细线 |
| 找一个动起来的主视觉 | `templates/motion-16.html` 动效库 | 16 组 Three.js 动效，点选预览 + 复制核心代码 |
| 要人动手、要演情景、要看空间层次 | `templates/interactive-scenes.html` 交互情景库 | 13 组可玩可演场景：引力/画笔/涟漪/参数 · 流转/路口/雷达/扩散 · 流程/变形/回放 · 视差/隧道 |
| **一组数字**（占比 / 排名 / 流程 / 时间线 / 分布） | **`minicharts` 技能**（不是模板） | 每个数字画成主题里的实物，手绘、按比例、可点 |

**套用规则**

- **内容是一组数字，先想 `minicharts`，不要先想展示台。** 方块榜和仪表盘只能把数字摊成通用图表，
  长得像报表；`minicharts` 把每个数画成这件事里的实物（花钱 → 一堆硬币切成的饼，通勤 → 一排鞋盒），
  线条手绘、角度按比例、每块能点。触发词：占比、排名、流程、时间线、分布、预算、账单、耗时、销量。
  它自带 `SKILL.md`、54 个示例和校验脚本，按它的工作流走（先跑 `--examples <id>` 看范例，再从范例改）。

- **先看形状，不看名字**。榜 / 叙事 / 仪表盘 / 拓扑四者不重叠：选错比从零写还慢。
- **动效库 vs 交互情景库**：`motion-16` 是背景，打开就自己动；`interactive-scenes` 要人参与——能拖、能点、能演一段过程、能看远近层次。用户说「互动」「演示」「情景」「我想试试」时走后者。
- **能套就套**：复制到产出目录，只改数据区 + 文案，保留动效层。每个骨架文件头有「几处要改」，先读那 30 行。
- **模板是外链库，交付前必须 bundle**：模板里写的是 `<script src="assets/three.min.js"></script>`，所以每个模板只有 20–38KB、能一次读完；
  改完跑 `node scripts/bundle.mjs explain/<主题>.html` 把库内联回去。漏了这步，页面换目录打开就 Three.js 404、动效全黑。
- **套不上就自己写**，别把内容硬塞进不合适的骨架。但自己写的也必须带动效和交互 —— 值不值得动，看内容有没有「因果 / 可调 / 关系」。
- 产出默认写到 cwd 下的 `explain/`；用户指定则以用户为准。

**别被自检第 1 条误伤**：那条「不要做成仪表盘」针对的是**讲解型**页面；展示台是**呈现型**，本来就该有图表、数字和轨道。

## 快路：草稿 → 一页排版（am CLI）

内容是一页纸能说清的**结论 / 对比 / 流程 / 状态机 / 架构 / 排错**时，别手写 HTML：只写扩展 Markdown 草稿，
让 `scripts/am.mjs` 排版。它是单文件 CLI，无依赖，只要 Node 20+。

```bash
node scripts/am.mjs render - <<'AM_EOF'
---
title: 标题
---
## A 面板标题
```flow
A -> B: 标签
```
AM_EOF
```

- **frontmatter**：`template: sheet`（一屏总览，默认）、`doc`（线性讲解，3+ 节带目录轨，`outline: left|right`）或 `explorer`（交互式架构浏览：每个 `##` 是一层，一层一个 `flow` + 一个 `steps`，`### 项` 写细节，节点名等于另一层标题就能下钻；写前先跑 `am help explorer`）；`theme: auto|blueprint|shadcn|paper`；`cols`、`file`、`subtitle`、`source`。
- **面板**：`## A 标题 {span=2}`；面板字母可省；`{bare}` 去掉标题栏；表格后 `{table sort filter}` 开启排序与筛选。
- **组件按信息形状选**：`flow` / `state` / `er` / `class` / `api` / `sequence` / `tree` / `timeline` / `limits` / `chart`（`bar|line|pie`，首行 `| p50 | p95` 命名系列）/ `annot` / `kv` / `callout` / `ask` / `steps` / `diff`（`file=路径`），以及 markdown 表格（状态列写 `ok/no/warn`）。
- **结构改动**：`flow` / `state` / `tree` / `er` / `api` 行首写 `+ ` 新增、`- ` 删除、`~ ` 改动，页面自带 Changes 视图和 Before/After 切换；代码差异用 `diff` 块。
- **`ask` 组件**：用户必须先拍板的分叉，写成卡片（`* 推荐项 \| 说明`、`- 其他项`）；选项下缩进 `:::` 块加预览，加 `cards` 排成网格。`mirror_asks` 默认开：宿主有提问工具时，回复后把页面里的 ask 镜像成提问；CLI 打出 `! Ask mirroring is off` 就不镜像。
- **图片**：只放本地文件，alt 写「这张图展示什么」；页面里点图或按 Enter/Space 放大，Esc 关闭。
- **设置**：`am config set` 支持 `open` / `theme` / `mode` / `style` / `scale` / `voice` / `update_check` / `close_after_reply` / `comments_open` / `mirror_asks` / `resize`（doc/sheet 页加页面宽度菜单）/ `colophon`；说明见 `references/am/settings.md`。
- **改一个面板不重排全页**：`node scripts/am.mjs patch page.html --panel "面板标题"`。
- **受控语言检查**：`render` 默认只警告；`--style strict` 不达标不出页。规则来自 ASD-STE100：一句一事、结论先行、不复述、不说「我读了文件」。
- 语法全文：`node scripts/am.mjs help format`、`am help <组件>`、`am list`；原技能说明见 `references/borrowed/answer-me-with-html.md`。

**什么时候走快路，什么时候套模板**：一页纸、文字+图为主、不需要自播放/强交互 → 快路；
要动效、可调参数、自播放、拓扑点选 → 走上面的展示台骨架；实测 / 调研报告（结论 + 多指标对比 + 明细）→ `templates/showcase-report.html`。两条路的交付规则（bundle、write 登记）相同。
有层级、每个部件要超过一行解释的系统 → 快路里的 `explorer` 模板。

**讲解视频**：`am video`（3Blue1Brown 风格）仅在用户明确要视频时用；配音默认 ElevenLabs（有 key 时），否则系统语音，都没有就只出字幕；ElevenLabs 拒用默认语音时整片改用系统语音，CLI 会打 `! ElevenLabs refused…` 提醒，要转告用户。详见 `references/am/video.md`。

## 图：工具与尺寸

| 要画的图 | 用哪个 |
|---|---|
| 单链 3–6 节点、标签能用英文 | `diagram`（D2），一次调用 |
| **中文标签**，或**任何并列 / 分叉** | `svg-mcp` |
| 对照 / 枚举 / 状态矩阵 | markdown 表格 |

D2 的两个硬限制：**中文标签必崩**（字符按宽度 1 计，实际占 2，框线必错位）；**只支持单链**
（两个节点并排就崩）。`svg-mcp` 没有这些限制，代价是多几次调用：

```
create_document(width, height)
add_diagram_graph({nodes:[{id,label,kind}], edges:[{from,to,label}]})   # 自带分层布局
render_document()   # 自己看一眼
export_render(format="png" | "svg", path=...)
```

节点 `kind` 用 `service` / `datastore` / `note` / `decision`；`label` 里的 `\n` 会换行。

**尺寸按手机定**（图主要在手机上看）：竖版优先，画布宽 400–560，字号 ≥11px；宁可拆两张；
要出宽版（电脑 / 幻灯片）先问一句。画布给太大会让图缩在角落（内容区 640×180 → 画布 780×250 正好）。

**图崩了不要退回段落** —— 换工具或换标签语言重试，一次尝试的成本远低于丢掉结构。

## 送达：必须用 write

pi-web 只把 **`write` / `edit` / `apply_patch` 调用过的路径**当附件卡片。`bash` 里的
`cp` / `sed` / `python` 造出来的文件不会有卡片 —— 只有一行路径，用户手机上点不开。

- **`.html` / `.svg`（文本）**：`write` 直接写成品。一次到位，别走「bash 生成 → read → write」（白花一倍 token）。
- **PNG / GIF（二进制）**：`write` 写不进去，要两拍 —— ① `write` 一个同路径的占位文件（作用是**登记**路径，
  不是写内容）② 真工具（如 `svg-mcp export_render`）把该路径**覆盖**成真图。**顺序不能反**。
- 附件只挂在**含该调用的那条消息**上：每轮都要重新登记，历史消息不会追溯补。

*判据：用户回「看到了」，而不是你又丢了个路径给他。*

## 交付前自检（L3/L4）

逐条对着实际产出过一遍，别凭记忆。发现就打回去改，不留「下版再说」。

1. **文章，不是仪表盘** —— 没有 KPI 大数字卡、指标网格、状态徽章、彩色 callout、满页圆角卡片壳。正文驱动理解，图服务叙述。*判据：换个话题这套设计几乎不用改，就是太通用。*
2. **打开就有东西看** —— 没有空白画布，没有「点击开始」。默认状态就在演示那个现象。
3. **默认值夸张到现象可见** —— 教学清晰度优先于真实；读者能调小，看不出就学不到。
4. **慢到能看清因果** —— 动画放慢；循环演示干净复位，不继承上一轮的累积状态。
5. **视觉语言全场一致** —— 同一变量同一种颜色；半径画成虚线圆，每张图都是虚线圆。

正文本身也要过关：无堆砌破折号、无「不是 X 而是 Y」的否定翻转、无结尾大总结。改法见 `references/anti-slop.md`。

**验证不靠眼睛猜** —— 横向溢出、JS 语法、外链清单、移动端表格，都有确定性检查；具体命令见 `references/visual-baseline.md` 末尾。

**页内跳转别用裸 `#锚点`**：pi-web 预览是沙箱 iframe，`<a href="#...">` 会触发跨文档导航被拒（灰页），相对文件链接也跳不了。页内定位用 `button` + `scrollIntoView()`；`am.mjs` 生成的页面已带点击拦截脚本（`amLinkNotice`），手写页要自己带。`audit_html.py` 会报裸锚点。

**`am.mjs` 的本地补丁**：除锚点拦截外，手机端（≤760px）工具栏换行并自带底色、Markdown 表格堆叠成卡片、explorer「适应窗口」可缩到全图；动作层含缓动变量（`--am-ease-out` / `--am-ease-spring`）、玻璃工具栏与浮层（评论框 / 宽度面板 / 导出菜单）、面板指针聚光、标题与面板小标题逐字入场（动画结束还原纯文本以保字偶距）、页头缓慢渐变底、面板错峰与窗口缩放时的 FLIP 重排、`details` 高度过渡、KV / limits / 图表数值滚动（NumberFlow 式）、图表柱错峰生长、时间线与步骤错峰、表格排序 FLIP、可排序表格行拖拽重排（dnd-kit 式，邻居 FLIP）、复制按钮回弹与按钮扫光、limits 条生长与流光、ask 选项自绘弹簧勾选/单选，以及 paper 纸纹与 blueprint 网格底；全部挂在 `prefers-reduced-motion: no-preference` 下。`html` / `svg` 围栏里的内联 `<script>` 会被收集进 CSP 哈希（只取非空脚本、忽略注释与 `<textarea>` 里的内容），可直接在围栏内写交互。再同步上游 `am.mjs` 时这些补丁要一起回灌。

### 手机端验收（390px）

1. **390 CSS px 下**没有重叠、裁切、整页横向滚动，主按钮够得着。
2. **决策顺序**：先调空间或换行，再考虑截断、只留图标、收进更多菜单。
3. **截断要有去处**：被截掉的内容必须能在别处看到全文；错误信息不能截。
4. **标题优先完整显示**，放不下就换行。
5. **只留图标**：图标含义明确 + 有 tooltip，两个都要。
6. **hover** 写在 `@media (hover: hover)` 里，手机点一下不能残留 hover 样式；手机上辅助性 tooltip 不显示，解释性 tooltip 支持点开。
7. **输入框**触屏字号 ≥16px（防止 iOS 聚焦放大），布局不解析 UA。

## 读一份材料：文档 / PDF / 长文（阅读理解）

用户丢来一份长文档 / PDF / 文章要「讲清楚」时，先保证**不转述错**，再谈形态。

1. **定范围** —— 超过约 30 页不要整本做，挑自成一体的一节；要全书地图就明说它来自目录。
2. **定读法** —— 叙事沉浸 / 概念探索 / 查读 / 数据钻取 / 论证拆解，选错读法后面全错（表见 `references/pdf/reading-modes.md`）。
3. **建事实账本**（写页面之前，最不能跳）—— 每个数字、引语、人名、年份、规则、因果说法列成 `id → 原文页码 → 原句 → 中文转述`；错误几乎都出在转述这一步。逐条对照 `references/pdf/fidelity-checklist.md`。
4. **定结构** —— 首屏 30 秒版（一句结论 + 一张全局图）；≤7 个场景；默认可见 ≤2500 汉字，多的折叠；≥2 处「先猜再看」；结尾 3 道自测。
5. **画主视觉** —— 只画 2–4 幅大的；不拿基本几何形拼人、不画卡通脸、不用 emoji；写美术方向不写技法细节。
6. **写页面** —— 单文件、零外部依赖、出处角标可点回原文、明暗/字号切换、手机竖屏可用；按 `references/pdf/page-contract.md`。
7. **自检** —— `python3 scripts/audit_html.py <index.html>`（外链、可见字数、角标数、必备功能、带数字的句子）；再挑最硬的 12 处说法回原文逐条核对，对不上就改/删/标「推测」。

完整工作流与反例见 `references/borrowed/pdf-to-interactive-web.md`；单文件提示词见 `references/pdf/prompt-standalone.md`。

## 参考

| 档 | 读 |
|---|---|
| L1 受控语言的中文规则与反例 | `references/controlled-zh.md` |
| L3/L4 视觉反 slop 清单 | `references/anti-slop.md` |
| L3/L4 编辑设计案例与可复用模式（首屏、字体、节奏、记忆点） | `references/editorial-design.md` |
| L3/L4 教学法、层级与交互模式 | `references/pedagogy.md` |
| L3/L4 纸墨视觉体系、排版数值、五个坑、验证清单 | `references/visual-baseline.md` |
| 免费素材站摘录（图标/配色/插画/字体/图片） | `references/free-resources.md` |
| 路由：内容形状 → 模板的判定表、反例、套用与 bundle | `templates/ROUTING.md` |
| L3 交互页骨架 | `templates/interactive-page.html` |
| L4 自播放引擎（视频式：画面 + 大字幕 + 详情抽屉）+ DECK 格式 | `templates/autoplay.html` |
| 展示台 · 方块榜 / 叙事 / 仪表盘 / 拓扑 | `templates/showcase-*.html` |
| L3 讲法骨架 · 四套主题 + 8 类内容 | `templates/skeleton-*.html` |
| Three.js 动效 · 16 组可复制 | `templates/motion-16.html` |
| 交互情景 · 13 组可玩可演 | `templates/interactive-scenes.html` |
| Three.js 共享库（模板外链它，交付前由 bundle 内联） | `templates/assets/three.min.js` |
| 路由打分 / 打包内联 | `scripts/route.mjs`、`scripts/bundle.mjs` |
| 一页纸草稿渲染 / 面板修补 / 风格检查 | `scripts/am.mjs`（`render` / `patch` / `lint`） |
| am 快路组件与设置、代码库讲解、讲解视频 | `references/am/`、`references/borrowed/answer-me-with-html.md` |
| 文档阅读页：读法、事实账本、页面契约、自检 | `references/pdf/`、`scripts/audit_html.py` |

产出默认写到 cwd 下的 `explain/`（用户指定则以用户为准），文件名用内容主题，不用 `output.html`。

## 借鉴与出处

- 骨架、阶梯、模板与脚本来自 [humanlayer/skills](https://github.com/humanlayer/skills) 的 `show-me`（pin `653b641`），本地改写并更名为 `d-showme`。
- **answer-me-with-html**（同步至 0.6.6）：草稿→CLI 排版、组件库、STE 受控语言检查、面板 patch、explorer 模板 —— `scripts/am.mjs`、`references/am/`、`licenses/OFL-Bangers.txt`、`references/borrowed/answer-me-with-html.md`。
- **pdf-to-interactive-web**：读法分类、事实账本、≤7 场景 / ≤2500 字约束、`audit_html.py` —— `references/pdf/`、`scripts/audit_html.py`、`references/borrowed/pdf-to-interactive-web.md`。

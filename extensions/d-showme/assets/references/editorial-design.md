# 案例与编辑设计规则（L3/L4）

这份文件回答一件事：**怎么让一页 HTML 看起来像为这份内容做的，而不是模板换字。**
下面每个案例都可点开核对；规则从案例里提炼，不要求照抄风格。

## 案例库

| 案例 | 看什么 |
|---|---|
| [The Pudding · Pockets](https://uiskills.design/zh/websites/pudding-pockets) | 把「裤袋能装下什么」做成可比较的实物轮廓；首屏就是一个可玩的问题，不是一个封面 |
| [The Pudding · A Journey Through Infertility](https://newsdesigner.com/article/how-a-dual-path-game-like-approach-shaped-the-pudding-s-ivf-interactive.html) | 等距视角 + 双路径游戏化叙事，把长时间线做成可以走进去的空间 |
| [The Pudding · Life after Death?](https://newsdesigner.com/article/how-alvin-chang-turns-belief-into-a-walkable-data-story.html) | 让读者「走进」一个数据故事，而不是读一页图表 |
| [The Pudding · 制作过程](https://pudding.cool/process/how-to-make-dope-shit-part-2/) | 看 Pudding 怎么把设计当成流程的一部分，而不是最后套皮 |
| [Reuters Graphics](https://www.reuters.com/graphics/) | 数据新闻的版面秩序：图、注释、来源各就各位，信息密度高但不乱 |
| [Vogue Business · Gen Z report](https://noomoagency.com/work/vogue-business-gen-z-report-editorial-website) | 报告型内容如何用大字、强对比和滚动节奏承载编辑判断 |
| [Tubik · 13 Editorial Web Designs](https://tubikstudio.com/blog/media-editorial-website-design/) | 13 个编辑设计拆解：字体、留白、结构如何决定「读不读得下去」 |
| [Maxibestof · Editorial](https://maxibestof.one/websites/editorial) | 82+ 编辑设计案例与字体拆解，适合找气质参考 |
| [SenseNova · sn-md-to-html-report](https://github.com/OpenSenseNova/SenseNova-Skills/blob/main/skills/sn-md-to-html-report/SKILL.md) | 同类技能：报告 → 单文件 HTML；核心是保留事实、重组阅读、让设计从领域里长出来 |
| [awesome-interactive-journalism](https://github.com/wbkd/awesome-interactive-journalism) | 互动新闻项目清单，找「交互如何服务叙事」的参考 |

## 可复用模式

### 1. 首屏即论点
首屏先出现这份内容最值得看的那句话、机制、图或可互动瞬间。
不要默认「超大字标题 + 渐变底 + 一排统计卡」——除非主题本身就是数字，否则这只是封面，不是内容。

### 2. 字体承担性格
给 display / body / mono 三个角色分工：display 负责记忆点，body 负责耐读，mono 负责数字、代码、时间戳。
系统默认字体栈不应成为主角；同一页两到三种气质足够，别堆。中文正文必须有中文字体兜底。

### 3. 结构标记要传递信息
编号、眉题、分隔线、标签只有在内容本身有顺序、分组或层级时才用。
「01 / 02 / 03」如果只是装饰，删掉；真正的流程、排名、时间线才配序号。

### 4. 证据贴着判断
数字、引语、来源和脚注靠在它们支撑的那句判断旁边，而不是统一扔到页底。
读者应该在看到结论的同一屏看到证据。

### 5. 章节要有节奏
长页不是等权卡片堆叠：重章节给大版面，过渡章节给短句或留白，转场让读者停一下。
用疏密、轻重、动静制造节奏，而不是每章一个同款模块。

### 6. 一个记忆装置
每份页面至少有一个会被截图记住的来自主题的装置：一个图、一个版面机制、一个视觉隐喻或一个可互动瞬间。
判断标准：把它截出去，别人能认出这是这份报告；换成别的话题还成立，就是装饰。

### 7. 动效只服务理解
入场、滚动触发、悬停微交互都可以，但只放在「状态变化、因果演示、注意力转移」那一处。
其余地方克制；`prefers-reduced-motion` 必须降级，动效不能压过文字和证据。

### 8. 复杂度匹配
越繁复的方向越要完成度；越极简越要靠间距、字阶、对齐和细节。
「优雅」不是少或多，而是选定的方向执行到位；做一半的纹理、半截动效比不做更糟。

### 9. 文案也是设计
标题、导语、标签、按钮和注释都要当设计的一部分重写：压缩、合并、重组，但不发明事实、口径或结论强度。
删掉模板腔（「本文将探讨」「总而言之」「更快更稳更可靠」），让每一句都具体。

### 10. 换主题测试
交付前问：把这份页面换成完全不同的主题，设计几乎不用改吗？
是 → 太通用，返工；否 → 设计真的从内容里长出来了。

## 交付前扫一眼

- 首屏有没有一句明确的论点或一个核心机制？
- 有没有一个来自主题的记忆点？
- 换个主题这套设计还成立吗？
- 结构标记（编号/标签/分隔线）是在传递信息，还是装饰？
- 动效是否只集中在需要的地方？`prefers-reduced-motion` 能停吗？
- 390px 和桌面都看过，首屏、图表、表格、按钮没有坏吗？

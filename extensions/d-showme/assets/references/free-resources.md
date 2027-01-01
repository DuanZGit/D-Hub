# 免费素材站摘录（做 L3/L4 页面时按需取用）

来源：[Moh4696/300-free-resource-websites](https://github.com/Moh4696/300-free-resource-websites)，完整索引见
`/home/duanz/workspace/折腾折腾/docs/free-resources/index.html`（本地可搜索，300 条）。

只列做讲解页/决策台用得上的，按「页面里缺什么」找：

| 缺什么 | 站点 | 说明 |
|---|---|---|
| 线性图标 | https://lucide.dev | 开源 SVG 图标，复制 path 内联，别外链 |
| 图标聚合 | https://iconify.design | 多套图标统一搜索，SVG 直接拷 |
| 品牌图标 | https://simpleicons.org | GitHub/X/B站等品牌 SVG |
| 配色 | https://coolors.co | 生成配色方案（免费档够用） |
| 渐变 | https://uigradients.com | CSS 渐变值直接抄 |
| 背景纹理 | https://heropatterns.com | 纯 CSS 背景图案 |
| 渐变/纹理生成 | https://fffuel.co | SVG 生成器，导出后内联 |
| 插画 | https://undraw.co | 单色可换色插画 |
| 插画 | https://storyset.com | 人物/场景插画（看授权） |
| 字体 | https://fonts.google.com | 开源字体；页面要单文件，优先系统字体，确需字体则内嵌子集 |
| 字体 | https://fontshare.com | 免费商用字体 |
| 图片 | https://unsplash.com | 免费照片（看授权） |
| 图片/视频 | https://pexels.com | 免费图片与视频 |
| 视频背景 | https://coverr.co | 免费视频片段 |
| 图片/视频 | https://isorepublic.com | 免费图片/视频 |
| CC 素材搜索 | https://openverse.org | 聚合搜索 CC 授权素材 |

规则：
- 页面必须单文件自包含（`scripts/bundle.mjs` 只内联本地脚本），外部素材一律**下载后内联或转成 SVG/CSS**，不要留外链。
- 图片/视频体积大，讲解页优先用内联 SVG 画示意图；照片只在确需实景时用，压缩后内嵌。
- 素材授权以站点页面为准；署名要求看各站条款。

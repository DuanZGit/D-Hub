---
name: coffee
description: >-
  咖啡技能：萃取追踪、设备标定与排障（意式/手冲），以及 coffee.duanz.xin 咖啡工坊（Atelier）PWA 的部署与页面结构。
  用户提到「咖啡 / 萃取 / 磨豆机 / 意式 / 手冲 / 豆子 / 调参 / 排障 / dk 萃取 / dk 咖啡 / dk 磨豆机 / dk 意式」
  或「部署咖啡 / coffee.duanz.xin / 咖啡工坊上线」时使用。
version: 2.0
tags: [coffee, espresso, pourover, grinder, troubleshooting, deploy]
license: MIT
---

# 咖啡：萃取追踪 + 工坊部署

两条线：**喝**（记录、标定、排障、沉淀配方）和**看**（Atelier PWA 上线）。

## A. 萃取追踪与排障

> 核心：**测机器 → 记录参数 → 找问题层级 → 只改一个变量 → 沉淀配方**

决策前置：购机/配件/参数取舍类决策，先明确目标与预算、列出候选与权衡再定；萃取实验遵守「只改一个变量」。

### 工作流

```
0. 先读固定记录与未结项
   - records/duanz-coffee-log.md
   - 先结账上一杯的待验证项，再开新参数实验

1. 设备状态确认
   - 空放水量 / 盲碗压力 / 磨豆机零点与刻度体系 / 粉碗容量

2. 萃取参数记录
   - 直接把用户口述追加到 records/duanz-coffee-log.md
   - 缺失字段写「未记录」，不要求用户手填
   - 豆子 + 烘焙日期/度/状态；粉量 / 出液重量 / 研磨刻度
   - P1/P2 / 温度 / 压力；是否无底手柄 / WDT 布粉
   - 总时间 / 饮品配比 / 味道 / 喷溅

3. 问题层级判断
   - 先机器，再粉饼，再配方，再风味
   - 建压慢：先水路/设备标定，再粉饼
   - 压力高流速慢：研磨过细/粉量过多；压力低流速快：研磨过粗/粉量不足/通道
   - 喷溅：结块/布粉/WDT/粉碗/密封

4. 调整建议
   - 只改一个变量，说明保持不变的字段
   - 记录待验证项，不把推断写成事实

5. 沉淀配方
   - 稳定参数先记为阶段基准
   - 至少重复两次且关键参数一致，才升级为已验证配方
```

### 固定文件分工

- `records/duanz-coffee-log.md`：唯一长期追加的个人咖啡记录。
- `references/measurement-template.md`：空白逐杯记录模板，不放历史数据。
- `references/recording-requirements.md`：记录要求、问题层级、公式与输出规则。
- `references/espresso-troubleshooting.md`：机器排障参考。
- `profiles/duanz-coffee-setup.md`：设备与配方摘要。

### 原则

- 机器侧永远排第一
- 只改一个变量
- 标称刻度和实际刻度分开
- 评论区经验不能替代实测
- 研磨、粉量、压力、预浸泡不要同时改

## B. coffee.duanz.xin · Atelier 咖啡工坊（部署）

- 入口 `/` = `index.html`：选「意式 / 手冲」两条线（键盘 1/2），工作目录 `/home/duanz/workspace/咖啡咖啡/index.html`
- `/atelier_espresso_3007z_bricks_01s.html`：意式线（3007Z × Bricks 01S）
- `/atelier_pourover_donut.html`：手冲线（辛鹿甜甜圈滤杯 × 云南瑰夏 16g）
- 一条命令部署：`/home/duanz/workspace/咖啡咖啡/deploy.sh`（复制 3 个 html 到 `/var/www/coffee/` → 注入 manifest/SW 头 → 重写 manifest.json（name=Atelier）→ SW 版本刷 `coffee-v<时间戳>` → 自带 6 路径 200 检查）
- 注意：SW 对 HTML 走 network-first；**子页文件名不可改**（deploy.sh 与 SW SHELL 写死）；图标复用 `/var/www/coffee/icons/`

细节见 `references/deploy.md`。

use regex::Regex;
use serde_json::{json, Value};
use std::sync::OnceLock;

struct Route {
    id: &'static str,
    file: Option<&'static str>,
    kind: &'static str, // template | skill | tool
    title: &'static str,
    weight: f64,
    fit: &'static [&'static str],
    neg: &'static [&'static str],
    why: &'static str,
    how: &'static str,
}

const ROUTES: &[Route] = &[
    Route {
        id: "interactive-scenes",
        file: Some("templates/interactive-scenes.html"),
        kind: "template",
        title: "交互情景库 · 13 组可玩可演",
        weight: 1.0,
        fit: &["互动", "交互", "试试", "拖", "点", "演示", "情景", "模拟", "操作", "玩", "手感", "实验", "调节", "空间", "视差", "隧道"],
        neg: &["不要交互", "静态", "别动"],
        why: "要人动手才往下走：能拖、能点、能演一段过程、能看远近层次",
        how: "复制模板 → 读文件头「四类场景」表 → 复制一个 S[id] 的四件套（init/update/pointer/param），交付前跑 bundle 内联",
    },
    Route {
        id: "motion-16",
        file: Some("templates/motion-16.html"),
        kind: "template",
        title: "Three.js 动效库 · 16 组",
        weight: 1.0,
        fit: &["动效", "背景", "粒子", "流体", "星空", "主视觉", "氛围", "动画背景", "呼吸", "波动"],
        neg: &[],
        why: "只要一个自己动的背景，不需要人参与",
        how: "复制模板 → 点选预览复制那组核心代码到你的页面 → 交付前 bundle 内联",
    },
    Route {
        id: "skeleton-tech",
        file: Some("templates/skeleton-tech.html"),
        kind: "template",
        title: "讲法骨架 · 终端仪表盘",
        weight: 1.0,
        fit: &["参数", "配置", "清单", "规格", "终端", "命令行", "指标", "监控", "API", "报错", "接口文档"],
        neg: &[],
        why: "参数/规格/状态这类结构化清单，用状态条 + 编号导轨最清楚",
        how: "复制模板到 explain/ → 只改数据区与文案，保留栅格与动效层",
    },
    Route {
        id: "skeleton-ink",
        file: Some("templates/skeleton-ink.html"),
        kind: "template",
        title: "讲法骨架 · 书页",
        weight: 1.0,
        fit: &["概念", "原理", "为什么", "疏解", "观点", "短文", "讲清楚", "理解", "本质", "逻辑", "讲一下", "过程", "怎么回事", "机制"],
        neg: &[],
        why: "要讲一个概念而不是摆数据，竖排书脊 + 正文缩进让人肯读",
        how: "复制模板 → 换标题、正文与引用，保留排版节奏",
    },
    Route {
        id: "skeleton-mag",
        file: Some("templates/skeleton-mag.html"),
        kind: "template",
        title: "讲法骨架 · 杂志封面",
        weight: 1.0,
        fit: &["介绍", "发布", "报告", "产品", "年度", "总结", "亮点", "封面", "宣传"],
        neg: &[],
        why: "视觉冲击优先的介绍/报告，首字下沉 + 三栏 + 色块",
        how: "复制模板 → 换封面标题与三栏内容",
    },
    Route {
        id: "skeleton-zen",
        file: Some("templates/skeleton-zen.html"),
        kind: "template",
        title: "讲法骨架 · 留白卷",
        weight: 1.0,
        fit: &["一句话", "情绪", "留白", "极简", "感悟", "观点", "安静", "诗"],
        neg: &[],
        why: "只有一句话或一个观点时，留白比信息密度更有力",
        how: "复制模板 → 只换那一句与署名",
    },
    Route {
        id: "showcase-report",
        file: Some("templates/showcase-report.html"),
        kind: "template",
        title: "展示台 · 实测报告",
        weight: 1.2,
        fit: &["实测", "调研", "报告", "基准", "benchmark", "提速", "指标对比", "明细", "结论"],
        neg: &[],
        why: "结论已定的实测/调研报告：首屏结论 + 可切换指标对比条 + 可排序明细表",
        how: "复制模板 → 改页头文案、METRICS/SERIES 数据与正文两节",
    },
    Route {
        id: "showcase-board",
        file: Some("templates/showcase-board.html"),
        kind: "template",
        title: "展示台 · 方块榜",
        weight: 1.0,
        fit: &["排名", "排行", "倍数", "占比", "对比", "谁多", "榜单", "Top"],
        neg: &[],
        why: "已定结论的排名/倍数，方块数即数值最直观",
        how: "复制模板 → 改数据数组与基准线",
    },
    Route {
        id: "showcase-narrative",
        file: Some("templates/showcase-narrative.html"),
        kind: "template",
        title: "展示台 · 叙事",
        weight: 1.0,
        fit: &["经过", "历程", "时间线", "因果", "故事", "演变", "复盘", "怎么走到"],
        neg: &[],
        why: "有因果或时间顺序，时间轴播放 + 每幕重放",
        how: "复制模板 → 按幕填事件与动画",
    },
    Route {
        id: "showcase-dashboard",
        file: Some("templates/showcase-dashboard.html"),
        kind: "template",
        title: "展示台 · 仪表盘",
        weight: 1.0,
        fit: &["参数", "滑杆", "调参", "如果", "假设", "模型", "模拟结果", "敏感度"],
        neg: &[],
        why: "有参数可调、结果跟着变，滑杆最直接",
        how: "复制模板 → 接上你的计算函数",
    },
    Route {
        id: "showcase-topology",
        file: Some("templates/showcase-topology.html"),
        kind: "template",
        title: "展示台 · 拓扑",
        weight: 1.0,
        fit: &["架构", "链路", "依赖", "服务", "调用", "节点", "网络", "请求走", "怎么走", "走一遍", "拓扑"],
        neg: &[],
        why: "谁连着谁、节点细节多，点节点出详情 + 请求沿链走",
        how: "复制模板 → 改节点与边（有层级且每部件超一行解释也可走 am explorer）",
    },
    Route {
        id: "minicharts",
        file: None,
        kind: "skill",
        title: "minicharts 技能（不是模板）",
        weight: 1.6,
        fit: &["数字", "占比", "饼图", "漏斗", "预算", "花费", "统计", "分布", "增长"],
        neg: &[],
        why: "一组数字要画成主题里的实物，手绘、按比例、可点",
        how: "走 minicharts 技能自己的工作流（先 --examples 看范例再改）",
    },
    Route {
        id: "decision-deck",
        file: None,
        kind: "tool",
        title: "d_deck 决策台工具",
        weight: 1.6,
        fit: &["选哪个", "方案", "决策", "拍板", "取舍", "选项", "要不要"],
        neg: &[],
        why: "要用户拍板/勾选，卡片多选 + 一键复制提示词",
        how: "直接调 d_deck 工具出卡（传结构化 cards），不要手写展示页问「你选哪个」",
    },
];

struct Scored {
    route: &'static Route,
    score: f64,
    hits: Vec<String>,
}

pub fn route(query: &str) -> String {
    let text = query.trim();
    let mut scored: Vec<Scored> = ROUTES
        .iter()
        .map(|r| {
            let mut score = 0.0;
            let mut hits = Vec::new();
            for k in r.fit {
                if text.contains(k) {
                    score += 2.0 * r.weight;
                    hits.push((*k).to_string());
                }
            }
            for k in r.neg {
                if text.contains(k) {
                    score -= 3.0;
                    hits.push(format!("-{}", k));
                }
            }
            Scored { route: r, score, hits }
        })
        .collect();

    scored.sort_by(|a, b| b.score.partial_cmp(&a.score).unwrap_or(std::cmp::Ordering::Equal));

    let pos: Vec<&Scored> = scored.iter().filter(|s| s.score > 0.0).take(3).collect();
    let (fallback, chosen): (bool, Vec<(&Route, f64, Vec<String>)>) = if pos.is_empty() {
        let ink = &scored.iter().find(|s| s.route.id == "skeleton-ink").unwrap();
        let other = scored.iter().find(|s| s.route.id != "skeleton-ink").unwrap();
        (
            true,
            vec![
                (ink.route, ink.score, ink.hits.clone()),
                (other.route, other.score, other.hits.clone()),
            ],
        )
    } else {
        (
            false,
            pos.iter()
                .map(|s| (s.route, s.score, s.hits.clone()))
                .collect(),
        )
    };

    let candidates: Vec<Value> = chosen
        .iter()
        .map(|(r, score, hits)| {
            json!({
                "id": r.id,
                "kind": r.kind,
                "file": r.file,
                "title": r.title,
                "score": score,
                "hits": hits,
                "why": r.why,
                "how": r.how,
            })
        })
        .collect();

    let top_id = chosen.first().map(|c| c.0.id).unwrap_or("skeleton-ink");
    let hint = if top_id == "decision-deck" {
        "主题是让用户拍板：直接用 d_deck 工具出卡，不要出展示页收尾问选项。"
    } else if fallback {
        "没有强形状命中：一页纸结论/对比/流程优先用 action=render 走 am 快路，讲概念也可用返回的骨架。"
    } else {
        "候选骨架适合需要动效/强交互的场景；若内容一页纸能装下（结论+对比表+流程），优先 action=render 走 am 快路更省步骤。"
    };

    json!({
        "query": text,
        "fallback": fallback,
        "candidates": candidates,
        "hint": hint,
    })
    .to_string()
}

fn re(pattern: &'static str) -> &'static Regex {
    // 调用点只传静态字面量；按 pattern 字符串缓存
    static CACHE: OnceLock<std::sync::Mutex<Vec<(&'static str, &'static Regex)>>> = OnceLock::new();
    let cache = CACHE.get_or_init(|| std::sync::Mutex::new(Vec::new()));
    if let Some((_, r)) = cache.lock().unwrap().iter().find(|(k, _)| *k == pattern) {
        return r;
    }
    let compiled: &'static Regex = Box::leak(Box::new(Regex::new(pattern).expect("static regex")));
    cache.lock().unwrap().push((pattern, compiled));
    compiled
}

pub fn audit_html(html: &str) -> String {
    let mut errors: Vec<Value> = Vec::new();
    let mut warnings: Vec<Value> = Vec::new();

    // 1. viewport
    let has_viewport = re(r"(?i)<meta\b[^>]*>").find_iter(html).any(|m| {
        let t = m.as_str().to_lowercase();
        t.contains("name=") && t.contains("viewport")
    });
    if !has_viewport {
        errors.push(json!({
            "code": "missing-viewport",
            "message": "缺少 <meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">，手机端会按桌面宽度缩放。"
        }));
    }

    // 2. 外部资源（<a href> 普通链接不算资源）
    let mut external_resources: Vec<String> = Vec::new();
    let mut ext_script_or_css = 0usize;
    for tag_m in re(r"(?i)<(?:script|link)\b[^>]*>").find_iter(html) {
        let tag = tag_m.as_str();
        if let Some(cap) = re(r#"(?i)\b(?:src|href)\s*=\s*["']((?:https?:)?//[^"']+)["']"#).captures(tag) {
            let url = cap.get(1).unwrap().as_str();
            let is_link_canonical = tag.to_lowercase().contains("rel=\"canonical\"") || tag.to_lowercase().contains("rel='canonical'");
            if !is_link_canonical {
                ext_script_or_css += 1;
                if external_resources.len() < 10 {
                    external_resources.push(url.to_string());
                }
            }
        }
    }
    let mut ext_img = 0usize;
    for tag_m in re(r"(?i)<img\b[^>]*>").find_iter(html) {
        if let Some(cap) = re(r#"(?i)\bsrc\s*=\s*["']((?:https?:)?//[^"']+)["']"#).captures(tag_m.as_str()) {
            ext_img += 1;
            if external_resources.len() < 10 {
                external_resources.push(cap.get(1).unwrap().as_str().to_string());
            }
        }
    }
    if ext_script_or_css > 0 {
        errors.push(json!({
            "code": "external-script-css",
            "message": format!("有 {} 处外链脚本/样式（须自包含、无 CDN/网络字体，套模板后跑 action=bundle 内联）：{}", ext_script_or_css, external_resources.join("、"))
        }));
    }
    if ext_img > 0 {
        warnings.push(json!({
            "code": "external-image",
            "message": format!("有 {} 张外链图片（断网或防盗链会裂图，建议内嵌 base64 或改本地内联 SVG）", ext_img)
        }));
    }

    // 3. 裸 # 锚点（排除已有 amLinkNotice 或 preventDefault 拦截的页面）
    let bare_anchor_re = re(r#"(?i)<a\b[^>]*\bhref\s*=\s*["']#([^"']*)["']"#);
    let bare_anchors: Vec<&str> = bare_anchor_re.find_iter(html).map(|m| m.as_str()).collect();
    let has_anchor_guard = html.contains("amLinkNotice") || html.contains("preventDefault");
    if !bare_anchors.is_empty() && !has_anchor_guard {
        errors.push(json!({
            "code": "bare-hash-anchor",
            "message": format!("有 {} 处 <a href=\"#...\"> 裸锚点且无点击拦截（pi-web 预览沙箱 iframe 会触发跨文档导航被拒灰页），改用 <button> + scrollIntoView()，或加全局 click preventDefault 拦截", bare_anchors.len())
        }));
    }

    // 4. 移动端表格横向溢出 CSS
    let table_count = re(r"(?i)<table\b").find_iter(html).count();
    let style_css: String = re(r"(?is)<style[^>]*>(.*?)</style>")
        .captures_iter(html)
        .map(|c| c.get(1).map(|m| m.as_str()).unwrap_or(""))
        .collect::<Vec<_>>()
        .join("\n")
        .to_lowercase();
    let has_overflow_css = style_css.contains("overflow-x") || style_css.contains("overflow:auto") || style_css.contains("overflow: auto") || style_css.contains("overflow:scroll");
    if table_count > 0 && !has_overflow_css {
        warnings.push(json!({
            "code": "table-overflow-risk",
            "message": format!("页面含 {} 个 <table> 但 CSS 未见 overflow-x 滚动规则，手机 390px 易撑破版面；加 table {{ display:block; max-width:100%; overflow-x:auto }} 或给表格外包 overflow-x:auto 容器", table_count)
        }));
    }

    // 5. 触屏输入框字号（防 iOS 聚焦放大）
    let input_count = re(r"(?i)<(?:input|textarea)\b").find_iter(html).count();
    if input_count > 0 && !style_css.contains("16px") {
        warnings.push(json!({
            "code": "input-font-size",
            "message": "页面有输入框但 CSS 未见 16px 字号声明，iOS 聚焦可能自动放大页面；触屏输入框字号设为 ≥16px"
        }));
    }

    json!({
        "ok": errors.is_empty(),
        "errors": errors,
        "warnings": warnings,
        "stats": {
            "bytes": html.len(),
            "tables": table_count,
            "externalResourceTags": ext_script_or_css,
            "externalImages": ext_img,
            "bareAnchors": bare_anchors.len(),
            "hasAnchorGuard": has_anchor_guard,
            "hasViewport": has_viewport,
        }
    })
    .to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn route_matches_report() {
        let v: Value = serde_json::from_str(&route("实测报告 指标对比 结论")).unwrap();
        assert_eq!(v["fallback"], false);
        assert_eq!(v["candidates"][0]["id"], "showcase-report");
    }

    #[test]
    fn audit_flags_handwritten_page() {
        let v: Value = serde_json::from_str(&audit_html("<html><body><a href=\"#x\">go</a><table><tr><td>1</td></tr></table></body></html>")).unwrap();
        assert_eq!(v["ok"], false);
        assert_eq!(v["errors"].as_array().unwrap().len(), 2);
        assert!(!v["warnings"].as_array().unwrap().is_empty());
    }
}

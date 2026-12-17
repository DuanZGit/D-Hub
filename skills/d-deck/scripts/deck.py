#!/usr/bin/env python3
"""决策台生成器：把一份简写稿（.deck.md）套进 decision-deck-template.html。

用法:  python3 skills/d-deck/scripts/deck.py 稿子.deck.md [-o 输出.html]
不给 -o 时输出到稿子同目录、同名 .html。图片相对路径按稿子所在目录解析，
默认缩图后内嵌进 HTML（pi-web 预览、拷走都不断图）；--no-embed 保持外链。

简写稿语法（一行一条，按行首识别；其余行都算当前卡的背景说明）:

  # 页面标题
  > 页面副标题（可多行）
  hero: 图片路径 | 说明
  record: off                     不在复制内容末尾附「决策记录」

  ## a1 卡片标题                  编号首字母定徽标 a 立即做 / b 需权衡 / c 需给信息 / d 你来办
  multi                           本卡可多选
  img: 路径 | 说明                单张配图
  gal: 路径 | 说明                图组，每行一张，2 列
  link: 名称 | URL                资料链接，可多行
  cmp: | 方案A | 方案B            对比表首行（表头）
  cmp: 代价 | … | …               对比表其余行
  sub: 子项文字                   子勾选清单（默认勾上；行首写 sub!: 默认不勾）
  ph: 输入框提示语
  * 标签 | 说明                   推荐项（默认选中；没写「推荐」会自动补「（推荐）」）
  - 标签 | 说明                   普通选项，数量不限
  +试点  +分步  +延后  +问我  +对比   追加常用的推进方式选项（见 MACROS）
  -other  -ignore                 去掉自动追加的「其他」「跳过」
  其他任何行                      背景说明，连续行合并，空行分段

每张卡末尾自动追加「其他（我自己指定）」和「忽略/跳过」。
"""
import argparse, json, re, sys
from pathlib import Path

TEMPLATE = Path(__file__).with_name("decision-deck-template.html")
BADGE = {"a": ("badge-a", "立即做"), "b": ("badge-b", "需权衡"),
         "c": ("badge-c", "需给信息"), "d": ("badge-d", "你来办")}
MACROS = {
    "试点": ("先小范围试一次再定", "先拿一个最小样本跑通，看结果再决定要不要铺开"),
    "分步": ("拆成几步，每步做完给我看", "每一步单独验收，不对就在这一步停"),
    "延后": ("记成待办，以后再说", "现在不做，写进待办，不占当前进度"),
    "问我": ("先给我更多信息再定", "补充背景 / 数据 / 样例后再选，选中后在输入框写想看什么"),
    "对比": ("把两三个方案都做个小样对比", "多花一点时间，各出一份小样并排看"),
}
BADGE_D_CSS = ".badge-d { background: transparent; color: var(--ink-soft); border: var(--ctl-w) dashed var(--ink-soft); }"


def split2(s):
    a, _, b = s.partition("|")
    return a.strip(), b.strip()


def parse(text):
    page = {"title": "", "sub": [], "hero": "", "heroCaption": "", "record": True}
    items, cur = [], None

    def para(line):
        if cur is None:
            return
        cur["_desc"].append(line)

    for raw in text.splitlines():
        line = raw.rstrip()
        s = line.strip()
        if cur is None and s.startswith("# ") and not s.startswith("## "):
            page["title"] = s[2:].strip(); continue
        if cur is None and s.startswith(">"):
            page["sub"].append(s[1:].strip()); continue
        if cur is None and s.startswith("hero:"):
            page["hero"], page["heroCaption"] = split2(s[5:]); continue
        if cur is None and s.startswith("record:"):
            page["record"] = s[7:].strip().lower() not in ("off", "no", "false", "0"); continue
        if s.startswith("## "):
            head = s[3:].strip()
            m = re.match(r"([a-dA-D])(\d+)\s+(.*)", head)
            if not m:
                sys.exit(f"卡片标题要以 a1/b2/c3/d1 这类编号开头：{head}")
            letter, num, title = m.group(1).lower(), m.group(2), m.group(3).strip()
            badge, word = BADGE[letter]
            cur = {"id": f"{letter}{num}", "badge": badge, "badgeText": f"{letter}{num} · {word}",
                   "title": title, "_desc": [], "options": [], "_other": True, "_ignore": True}
            items.append(cur); continue
        if cur is None:
            continue
        if s == "multi":
            cur["multi"] = True
        elif s.startswith("img:"):
            src, cap = split2(s[4:]); cur["image"] = {"src": src, "caption": cap}
        elif s.startswith("gal:"):
            src, cap = split2(s[4:]); cur.setdefault("gallery", []).append({"src": src, "caption": cap})
        elif s.startswith("link:"):
            lab, url = split2(s[5:]); cur.setdefault("links", []).append({"label": lab, "url": url})
        elif s.startswith("cmp:"):
            cells = [c.strip() for c in s[4:].split("|")]
            cmp = cur.setdefault("compare", {"headers": None, "rows": []})
            if cmp["headers"] is None:
                cmp["headers"] = cells
            else:
                cmp["rows"].append(cells)
        elif s.startswith("sub!:") or s.startswith("sub:"):
            off = s.startswith("sub!:")
            lab = s[5:].strip() if off else s[4:].strip()
            subs = cur.setdefault("subItems", [])
            subs.append({"key": f"s{len(subs) + 1}", "label": lab, "checked": not off})
            cur["isChecklist"] = True
        elif s.startswith("ph:"):
            cur["customPlaceholder"] = s[3:].strip()
        elif s in ("-other", "-ignore"):
            cur["_" + s[1:]] = False
        elif re.fullmatch(r"(\+\S+\s*)+", s):
            for name in re.findall(r"\+(\S+)", s):
                if name not in MACROS:
                    sys.exit(f"未知的推进方式 +{name}，可用：{' '.join('+' + k for k in MACROS)}")
                lab, note = MACROS[name]
                cur["options"].append({"key": f"o{len(cur['options']) + 1}", "label": lab, "note": note})
        elif s.startswith("* ") or s.startswith("- "):
            lab, note = split2(s[2:])
            if s[0] == "*":
                if "推荐" not in lab:
                    lab += "（推荐）"
                if "defaultOpt" in cur and not cur.get("multi"):
                    sys.exit(f"{cur['id']} 有多个推荐项，单选卡只能有一个（多选卡请先写 multi）")
            opt = {"key": f"o{len(cur['options']) + 1}", "label": lab, "note": note}
            cur["options"].append(opt)
            if s[0] == "*":
                cur.setdefault("_defaults", []).append(opt["key"])
                cur.setdefault("defaultOpt", opt["key"])
        else:
            para(s)

    for it in items:
        paras = "\n".join(it.pop("_desc")).strip()
        it["desc"] = re.sub(r"\n{2,}", "\n\n", paras).replace("\n\n", "<br><br>").replace("\n", "")
        if it.pop("_other"):
            it["options"].append({"key": "other", "label": "其他（我自己指定）", "note": "选中后在下方输入框填写你的要求"})
        if it.pop("_ignore"):
            it["options"].append({"key": "ignore", "label": "忽略/跳过", "note": "暂不处理，维持现状"})
        it.pop("_defaults", None)
        if "defaultOpt" not in it:
            it["defaultOpt"] = it["options"][0]["key"] if it["options"] else "ignore"
        if it.get("compare") and not it["compare"]["rows"]:
            it.pop("compare")
        if len([o for o in it["options"] if o["key"] not in ("other", "ignore")]) < 2:
            print(f"提醒：{it['id']} 只有不到 2 个实际选项", file=sys.stderr)
    if not page["title"]:
        sys.exit("缺少页面标题（第一行写 # 标题）")
    if not items:
        sys.exit("一张卡都没有（用 ## a1 标题 开卡）")
    return page, items


def render(page, items):
    html = TEMPLATE.read_text(encoding="utf-8")
    esc = lambda t: t.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
    html = html.replace("{{PAGE_TITLE}}", esc(page["title"]))
    html = html.replace("{{PAGE_SUBTITLE}}", esc(" ".join(page["sub"])))
    data = json.dumps(items, ensure_ascii=False, indent=2).replace("</", "<\\/")
    html, n = re.subn(r"const initialItemsData = \[.*?\n    \];", lambda _: f"const initialItemsData = {data};",
                      html, count=1, flags=re.S)
    if n != 1:
        sys.exit("模板里找不到 initialItemsData，模板结构变了")
    extra = json.dumps({"hero": page["hero"], "heroCaption": page["heroCaption"], "attachRecord": page["record"]},
                       ensure_ascii=False)
    html, n = re.subn(r"const PAGE_EXTRA = \{.*?\n    \};", lambda _: f"const PAGE_EXTRA = {extra};",
                      html, count=1, flags=re.S)
    if n != 1:
        sys.exit("模板里找不到 PAGE_EXTRA，模板结构变了")
    if ".badge-d" not in html:
        html = html.replace(".badge-other {", BADGE_D_CSS + "\n    .badge-other {", 1)
    return html


def embed(path, max_side=1100, quality=82):
    """把本地图缩到最长边 max_side 的 JPEG 再转 data URI；没有 PIL 就原样内嵌。"""
    import base64, io
    try:
        from PIL import Image
        im = Image.open(path)
        im.thumbnail((max_side, max_side))
        buf = io.BytesIO()
        im.convert("RGB").save(buf, "JPEG", quality=quality)
        data, mime = buf.getvalue(), "image/jpeg"
    except ImportError:
        data = path.read_bytes()
        mime = "image/" + (path.suffix.lstrip(".").lower().replace("jpg", "jpeg") or "png")
    return f"data:{mime};base64," + base64.b64encode(data).decode()


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("spec")
    ap.add_argument("-o", "--out")
    ap.add_argument("--no-embed", action="store_true", help="本地图保持相对路径，不内嵌（默认内嵌）")
    a = ap.parse_args()
    spec = Path(a.spec)
    out = Path(a.out) if a.out else spec.with_suffix("").with_suffix(".html") if spec.name.endswith(".deck.md") \
        else spec.with_suffix(".html")
    page, items = parse(spec.read_text(encoding="utf-8"))
    missing = []

    def fix(src, where):
        # 本地图默认内嵌成 data URI：HTML 被 pi-web 预览、拷走或换目录打开时相对路径会断图
        if not src or re.match(r"(https?:|data:)", src):
            return src
        p = Path(src).expanduser()
        p = p if p.is_absolute() else (spec.parent / p)
        if not p.exists():
            missing.append(f"{where}: {src}")
            return src
        return src if a.no_embed else embed(p)

    for it in items:
        if it.get("image"):
            it["image"]["src"] = fix(it["image"]["src"], it["id"])
        for g in it.get("gallery", []):
            g["src"] = fix(g["src"], it["id"])
    page["hero"] = fix(page["hero"], "hero")
    out.write_text(render(page, items), encoding="utf-8")
    kb = out.stat().st_size // 1024
    print(f"{out}  {len(items)} 张卡，{sum(len(i['options']) for i in items)} 个选项，{kb} KB")
    for m in missing:
        print(f"提醒：图片不存在 {m}", file=sys.stderr)


if __name__ == "__main__":
    main()

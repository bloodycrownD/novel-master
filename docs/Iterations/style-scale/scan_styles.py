# -*- coding: utf-8 -*-
"""扫描 apps/mobile/src/styles 下全部 .styles.ts，统计数值档位与重复形态。

用法：python scan_styles.py
输出：同目录 usage.md（数值频率统计）与 combos.md（跨文件完全一致的属性组合）。
只读源码，不写任何源文件。
"""
import os
import re
import sys
import collections

ROOT = os.path.normpath(os.path.join(os.path.dirname(__file__), '..', '..', '..', 'apps', 'mobile', 'src', 'styles'))
OUT_DIR = os.path.dirname(os.path.abspath(__file__))

NUM = r'-?\d+(?:\.\d+)?'

# ---------- 词法辅助（跳过字符串字面量与嵌套括号） ----------

def skip_string(s, i):
    q = s[i]
    j = i + 1
    n = len(s)
    while j < n:
        if s[j] == '\\':
            j += 2
            continue
        if s[j] == q:
            return j + 1
        j += 1
    return n

OPEN = {'{': '}', '(': ')', '[': ']'}

def skip_balanced(s, i):
    depth = 0
    n = len(s)
    while i < n:
        c = s[i]
        if c in '\'"':
            i = skip_string(s, i)
            continue
        if c in OPEN:
            depth += 1
        elif c in OPEN.values():
            depth -= 1
            if depth == 0:
                return i + 1
        i += 1
    return n

def skip_value(s, i):
    """返回 value 结束位置（顶层逗号处或平衡组之后）。"""
    n = len(s)
    if i < n and s[i] in '{([':
        return skip_balanced(s, i)
    j = i
    while j < n:
        c = s[j]
        if c in '\'"':
            j = skip_string(s, j)
            continue
        if c == ',':
            return j
        if c in '{([':
            return skip_balanced(s, j)
        j += 1
    return n

def strip_comments(src):
    out = []
    i, n = 0, len(src)
    while i < n:
        c = src[i]
        if c in '\'"':
            j = skip_string(src, i)
            out.append(src[i:j])
            i = j
            continue
        if src.startswith('/*', i):
            j = src.find('*/', i + 2)
            j = n if j < 0 else j + 2
            out.append(' ')
            i = j
            continue
        if src.startswith('//', i):
            j = src.find('\n', i)
            j = n if j < 0 else j
            out.append(' ')
            i = j
            continue
        out.append(c)
        i += 1
    return ''.join(out)

# ---------- 解析对象字面量顶层条目 ----------

KEY_RE = re.compile(r'[A-Za-z_$][\w$]*\s*(?::)')

def parse_entries(body):
    """body 为去掉外层花括号的对象体；返回 [(key, value_src)]。"""
    entries = []
    i, n = 0, len(body)
    while i < n:
        c = body[i]
        if c in '\'"':
            i = skip_string(body, i)
            continue
        if c in '{([':
            i = skip_balanced(body, i)
            continue
        m = KEY_RE.match(body, i)
        if m:
            key = m.group(0).rsplit(':', 1)[0].strip()
            j = m.end()
            while j < n and body[j] in ' \t\r\n':
                j += 1
            k = skip_value(body, j)
            entries.append((key, body[j:k].strip().rstrip(',').strip()))
            i = k
            continue
        i += 1
    return entries

def find_create_object(src):
    """定位 StyleSheet.create( ... ) 里传出的对象体（去外层括号）。带不带 theme 参数都认。"""
    m = re.search(r'StyleSheet\.create\s*\(\s*(?:\([\w$\s,]*\)\s*=>\s*|[A-Za-z_$][\w$]*\s*=>\s*)?\(\s*\{', src)
    if m:
        start = m.end() - 1  # 指向 '{'
        end = skip_balanced(src, start)
        return src[start + 1:end - 1]
    # 兜底：create(theme => { ...; return {...}; }) 形态，取 return 的对象
    m = re.search(r'StyleSheet\.create\s*\(', src)
    if m:
        m2 = re.search(r'return\s*(?:\(\s*)?\{', src[m.end():])
        if m2:
            start = m.end() + m2.end() - 1
            end = skip_balanced(src, start)
            return src[start + 1:end - 1]
    return None

# ---------- 数值分类 ----------

CAT_OF_PROP = [
    (re.compile(r'^(padding|paddingTop|paddingBottom|paddingLeft|paddingRight|paddingHorizontal|paddingVertical)$'), 'padding'),
    (re.compile(r'^(margin|marginTop|marginBottom|marginLeft|marginRight|marginHorizontal|marginVertical)$'), 'margin'),
    (re.compile(r'^(gap|rowGap|columnGap)$'), 'gap'),
    (re.compile(r'^(top|bottom|left|right)$'), 'offset'),
    (re.compile(r'^fontSize$'), 'fontSize'),
    (re.compile(r'^lineHeight$'), 'lineHeight'),
    (re.compile(r'Radius$'), 'radius'),
    (re.compile(r'^(shadowOpacity|shadowRadius|elevation)$'), 'shadow-num'),
    (re.compile(r'^shadow(Offset)?(Width|Height)$'), 'shadow-offset'),
    (re.compile(r'^(borderWidth|borderTopWidth|borderBottomWidth|borderLeftWidth|borderRightWidth)$'), 'border-width'),
    (re.compile(r'^(width|height|minWidth|maxWidth|minHeight|maxHeight|size)$'), 'size'),
    (re.compile(r'^(flex|flexBasis|flexGrow|flexShrink|zIndex|opacity|scale|translateX|translateY|rotate|borderRadiusAllowDiscrepancy)$'), 'other'),
]

def categorize(prop):
    for rx, cat in CAT_OF_PROP:
        if rx.search(prop):  # 各模式自带 ^...$ 锚，search 等价 fullmatch；Radius$ 这种尾部模式只有 search 能命中
            return cat
    return 'other'

SHADOW_OFFSET_RE = re.compile(
    r'shadowOffset\s*:\s*\{\s*width\s*:\s*(%s)\s*,\s*height\s*:\s*(%s)\s*\}' % (NUM, NUM))
NUM_PROP_RE = re.compile(r'([A-Za-z_$][\w$]*)\s*:\s*(%s)\b' % NUM)
STR_PROP_RE = re.compile(r"([A-Za-z_$][\w$]*)\s*:\s*'([^']*)'")

def rel(path):
    return os.path.relpath(path, ROOT).replace('\\', '/')

# ---------- 组合签名（完全一致的属性组合） ----------

def canon_value(v):
    v = re.sub(r'\s+', '', v)
    if re.fullmatch(NUM, v):
        return 'n:' + v
    if re.fullmatch(r"'[^']*'", v):
        return 's:' + v
    if re.fullmatch(r'theme\.\w+', v) or re.fullmatch(r'StyleSheet\.\w+', v) or v in ('true', 'false', 'null', 'undefined'):
        return 'x:' + v
    if v.startswith('{') and v.endswith('}'):
        inner = parse_entries(v[1:-1])
        parts = sorted(key + '=' + canon_value(val) for key, val in inner)
        return 'o:{' + ';'.join(parts) + '}'
    if v.startswith('[') and v.endswith(']'):
        inner = split_array(v[1:-1])
        parts = sorted(canon_value(x) for x in inner)
        return 'a:[' + ';'.join(parts) + ']'
    return None  # 函数、运算、三元等动态形态：不可比较

def split_array(src):
    items, i, n = [], 0, len(src)
    while i < n:
        k = skip_value(src, i)
        seg = src[i:k].strip().rstrip(',').strip()
        if seg:
            items.append(seg)
        i = k + 1 if k < n and src[k] == ',' else k
    return items

def entry_signature(value_src):
    """完全静态的样式条目 → 规范签名；含动态形态 → None。"""
    v = value_src.strip()
    if '=>' in v or 'variants' in v or 'compoundVariants' in v or 'StyleSheet.create' in v:
        return None
    if not (v.startswith('{') and v.endswith('}')):
        return None
    items = parse_entries(v[1:-1])
    parts = []
    for key, val in items:
        c = canon_value(val)
        if c is None:
            return None
        parts.append(key + '=' + c)
    return ';'.join(sorted(parts))

def pretty_sig(sig):
    return '\n'.join('    ' + p for p in sig.split(';'))

# ---------- 主流程 ----------

def main():
    files = []
    for dirpath, _dirnames, filenames in os.walk(ROOT):
        for fn in filenames:
            if fn.endswith('.styles.ts'):
                files.append(os.path.join(dirpath, fn))
    files.sort()

    cat_value_files = collections.defaultdict(lambda: collections.defaultdict(set))  # cat -> val -> {files}
    cat_value_count = collections.defaultdict(lambda: collections.defaultdict(int))  # cat -> val -> count
    font_pairs = collections.defaultdict(lambda: collections.defaultdict(int))  # fontSize -> lineHeight -> count
    font_pair_files = collections.defaultdict(set)
    shadow_color_files = collections.defaultdict(set)
    shadow_color_count = collections.Counter()
    theme_token_use = collections.Counter()
    hairline_use = collections.Counter()
    sig_map = collections.defaultdict(lambda: collections.defaultdict(set))  # sig -> key -> {files}
    sig_count = collections.Counter()
    no_create = []
    variant_files = []

    for f in files:
        with open(f, encoding='utf-8') as fh:
            src = strip_comments(fh.read())
        body = find_create_object(src)
        if body is None:
            no_create.append(rel(f))
            continue
        if 'variants:' in src:
            variant_files.append(rel(f))
        for key, val in parse_entries(body):
            sig = entry_signature(val)
            if sig:
                sig_map[sig][key].add(rel(f))
            m_fs = re.search(r'fontSize\s*:\s*(%s)' % NUM, val)
            m_lh = re.search(r'lineHeight\s*:\s*(%s)' % NUM, val)
            if m_fs and m_lh:
                font_pairs[m_fs.group(1)][m_lh.group(1)] += 1
                font_pair_files[(m_fs.group(1), m_lh.group(1))].add(rel(f))
        # shadowOffset 单独吃掉，避免 width/height 落进 size 桶
        rest = SHADOW_OFFSET_RE.sub(lambda m: 'shadowOffset:__CAP__', src)
        for m in SHADOW_OFFSET_RE.finditer(src):
            for axis, v in (('width', m.group(1)), ('height', m.group(2))):
                cat_value_files['shadow-offset'][v].add(rel(f))
                cat_value_count['shadow-offset'][v] += 1
        for m in NUM_PROP_RE.finditer(rest):
            prop, val = m.group(1), m.group(2)
            cat = categorize(prop)
            cat_value_files[cat][val].add(rel(f))
            cat_value_count[cat][val] += 1
        for m in STR_PROP_RE.finditer(rest):
            prop, val = m.group(1), m.group(2)
            if prop == 'shadowColor':
                shadow_color_files[val].add(rel(f))
                shadow_color_count[val] += 1
        for m in re.finditer(r'theme\.(\w+)', src):
            theme_token_use[m.group(1)] += 1
        for m in re.finditer(r'(\w*Width)\s*:\s*StyleSheet\.hairlineWidth', src):
            hairline_use[m.group(1)] += 1

    order = ['padding', 'margin', 'gap', 'offset', 'fontSize', 'lineHeight', 'radius', 'shadow-offset', 'shadow-num', 'border-width', 'size', 'other']

    with open(os.path.join(OUT_DIR, 'usage.md'), 'w', encoding='utf-8', newline='\n') as out:
        out.write('# 样式数值用法统计（apps/mobile/src/styles，%d 个 .styles.ts 文件）\n\n' % len(files))
        out.write('统计口径：属性值是**数字字面量**的次数；`theme.*` 与 `StyleSheet.hairlineWidth` 不算字面量，另列。'
                  '统计含函数式样式（变体、动态函数）里的数值。文件数 = 出现该值的不同文件数。\n\n')
        if no_create:
            out.write('未按约定写出 `StyleSheet.create(theme => ({...}))` 的文件：`%s`\n\n' % '`, `'.join(no_create))
        out.write('## 已有主题 token 的使用次数\n\n')
        for tok, cnt in theme_token_use.most_common():
            out.write('- `theme.%s` × %d\n' % (tok, cnt))
        out.write('\n`StyleSheet.hairlineWidth` 按属性：')
        out.write(', '.join('%s × %d' % kv for kv in hairline_use.most_common()) or '（无）')
        out.write('\n\n## 各类别数值频率\n\n')
        for cat in order:
            vals = cat_value_count.get(cat)
            if not vals:
                continue
            total = sum(vals.values())
            out.write('### %s（合计 %d 处）\n\n' % (cat, total))
            out.write('| 值 | 次数 | 文件数 | 文件 |\n|---|---:|---:|---|\n')
            for val, cnt in sorted(vals.items(), key=lambda kv: (-kv[1], float(kv[0]))):
                fs = sorted(cat_value_files[cat][val])
                shown = '`, `'.join(fs[:12])
                more = '' if len(fs) <= 12 else ' 等 %d 个' % len(fs)
                out.write('| %s | %d | %d | `%s`%s |\n' % (val, cnt, len(fs), shown, more))
            out.write('\n')
        out.write('### shadowColor 字符串（阴影色）\n\n')
        out.write('| 值 | 次数 | 文件数 | 文件 |\n|---|---:|---:|---|\n')
        for val, cnt in shadow_color_count.most_common():
            fs = sorted(shadow_color_files[val])
            shown = '`, `'.join(fs[:12])
            more = '' if len(fs) <= 12 else ' 等 %d 个' % len(fs)
            out.write('| `%s` | %d | %d | `%s`%s |\n' % (val, cnt, len(fs), shown, more))
        out.write('\n使用变体（variants）的文件（%d 个）：`%s`\n\n' % (len(variant_files), '`, `'.join(variant_files)))
        out.write('## 同一样式条目里的 fontSize → lineHeight 配对\n\n')
        out.write('| fontSize | lineHeight | 次数 | 文件数 |\n|---|---|---:|---:|\n')
        rows = []
        for fs, lhs in font_pairs.items():
            for lh, cnt in lhs.items():
                rows.append((fs, lh, cnt, len(font_pair_files[(fs, lh)])))
        rows.sort(key=lambda r: (-r[2], float(r[0]), float(r[1])))
        for fs, lh, cnt, nf in rows:
            out.write('| %s | %s | %d | %d |\n' % (fs, lh, cnt, nf))
        out.write('\n（fontSize 与 lineHeight 至少一个取自 token 的条目不在此表。）\n')

    with open(os.path.join(OUT_DIR, 'combos.md'), 'w', encoding='utf-8', newline='\n') as out:
        out.write('# 跨文件完全一致的属性组合（候选预设）\n\n')
        out.write('只列出现于 ≥2 个文件的完全一致条目（属性集合与取值逐项相同，顺序无关；'
                  '含函数 / variants 的动态形态不参与比对）。\n\n')
        ranked = sorted(sig_map.items(), key=lambda kv: (-len(set().union(*kv[1].values())), -sig_count_total(kv)))
        for sig, keys in ranked:
            fs = sorted(set().union(*keys.values()))
            if len(fs) < 2:
                continue
            keynames = ', '.join('`%s`' % k for k in sorted(keys))
            out.write('## %s\n\n键名：%s（%d 处，%d 个文件）\n\n```ts\n%s\n```\n\n文件：`%s`\n\n'
                      % (sig[:48], keynames, sum(len(v) for v in keys.values()), len(fs), pretty_sig(sig), '`, `'.join(fs)))
    print('files=%d no_create=%d variant_files=%d sigs>=2files=%d' %
          (len(files), len(no_create), len(variant_files),
           sum(1 for sig, keys in sig_map.items() if len(set().union(*keys.values())) >= 2)))

def sig_count_total(kv):
    return sum(len(v) for v in kv[1].values())

if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf-8')
    main()

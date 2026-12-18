/**
 * T-CB6、T-CB8~T-CB13（mobile 侧）：markdown 代码块渲染。
 * - prepareTranscriptRichHtml 直调断言输出 HTML（sanitize-html mock 为透传，
 *   对齐 sanitize-rich-html.test.ts 的 mock-and-assert-options 模式）；
 * - T-CB13 与 apps/desktop/test/code-block-render.test.tsx 共享统一样例契约
 *   （data-lang 文案集合 + .hljs-* token 类名并集双端一致）；
 * - T-CB12：RN 回退路径维持纯文本现状（无 RenderHTML 树，只渲染 Text）。
 */
jest.mock('sanitize-html', () => {
    const fn = jest.fn((html: string) => html);
    (fn as {defaults?: unknown}).defaults = {
        allowedTags: ['p', 'a', 'span', 'div', 'pre', 'code'],
        allowedAttributes: {
            '*': ['style', 'class', 'id'],
            a: ['href', 'name', 'target', 'rel'],
        },
    };
    return fn;
});

import React from 'react';
import {create, act, type ReactTestRenderer} from 'react-test-renderer';
import {Text} from 'react-native';
import {TranscriptRichHtml} from '@/lib/logic/rich-content/prepare-transcript-rich-html';
import {RichContentBody} from '@/ui/rich-content/RichContentBody';
import {RICH_CONTENT_MAX_CHARS} from '@/lib/logic/rich-content/rich-content-limits';
import {LANG_ALIAS, HighlightCode} from '@/lib/logic/rich-content/highlight-code';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const {RichContentStyles} = require('@/web/shared/rich-content-styles') as {
    RichContentStyles: {buildCssRules: (selectors: readonly string[]) => string};
};

/** 双端统一验收样例（与 desktop test/code-block-render.test.tsx 保持同文）。 */
const UNIFIED_SAMPLE = [
    '```ts',
    'const greet = (name: string): string => `hi ${name}`; // comment',
    '```',
    '',
    '```python',
    'def add(a, b):',
    '    return a + b  # comment',
    '```',
    '',
    '```bash',
    'echo "hello" && ls -la',
    '```',
    '',
    '```shell',
    'echo shell-alias',
    '```',
    '',
    '```json',
    '{"name": "novel", "v": 1}',
    '```',
    '',
    '```sql',
    'SELECT id FROM chapters WHERE word_count > 1000;',
    '```',
    '',
    '```yaml',
    'name: build',
    'steps: [checkout, test]',
    '```',
    '',
    '```html',
    '<div class="x">text</div>',
    '```',
    '',
    '```css',
    '.a { color: red; }',
    '```',
    '',
    '```markdown',
    '# heading',
    '**bold**',
    '```',
    '',
    '```mjs',
    'import { readFile } from "node:fs/promises";',
    'export const load = async (p) => readFile(p, "utf8");',
    '```',
    '',
    '```',
    'no language fence',
    '```',
    '',
    '```rust',
    'fn main() { println!("cold"); }',
    '```',
    '',
    '```mermaid',
    'flowchart TD',
    'A-->B',
    '```',
    '',
    '```ts',
    `const longLine = "${'x'.repeat(130)}"; // long`,
    '```',
].join('\n');

/** T-CB13 契约（与 desktop 相同；钉死双端类名体系一致）。
 *  含 plain：统一样例里的 mjs / 无语言 fence / rust 三块按 MF-1 修订统一出 plain 标。 */
const UNIFIED_DATA_LANGS = [
    'bash',
    'css',
    'html',
    'json',
    'markdown',
    'plain',
    'python',
    'sql',
    'typescript',
    'yaml',
];
const UNIFIED_TOKEN_CLASSES = [
    'hljs-attr',
    'hljs-attribute',
    'hljs-built_in',
    'hljs-comment',
    'hljs-function',
    'hljs-keyword',
    'hljs-name',
    'hljs-number',
    'hljs-operator',
    'hljs-params',
    'hljs-punctuation',
    'hljs-section',
    'hljs-selector-class',
    'hljs-string',
    'hljs-strong',
    'hljs-subst',
    'hljs-tag',
    'hljs-title',
];

function collectDataLangs(html: string): string[] {
    return [
        ...new Set([...html.matchAll(/data-lang="([^"]*)"/g)].map(m => m[1]!)),
  ].sort();
}

function collectTokenClasses(html: string): string[] {
  const tokens = new Set<string>();
  for (const m of html.matchAll(/class="([^"]*)"/g)) {
        for (const cls of m[1]!.split(/\s+/)) {
            if (cls.startsWith('hljs-')) {
                tokens.add(cls);
            }
        }
    }
    return [...tokens].sort();
}

describe('code block render (mobile)', () => {
    it('T-CB6: ```ts → pre[data-lang=typescript] + code.language-ts hljs + 高亮 span', () => {
        const html = TranscriptRichHtml.prepare(
            '```ts\nconst greet = (name: string): string => `hi ${name}`; // comment\n```',
        );
        expect(html).toContain('<pre data-lang="typescript">');
        expect(html).toContain('class="language-ts hljs"');
        expect(html).toMatch(/<span class="hljs-keyword">/);
        expect(html).toMatch(/<span class="hljs-string">/);
        expect(html).toMatch(/<span class="hljs-comment">/);
    });

    it('T-CB8: ```mermaid → language-mermaid 保留、code 内无 hljs span（扫描链路不回归）', () => {
        const html = TranscriptRichHtml.prepare(
            '```mermaid\nflowchart TD\nA-->B\n```',
        );
        expect(html).toContain('language-mermaid');
        expect(html).toContain('flowchart TD');
        expect(html).not.toContain('hljs');
        expect(html).not.toContain('data-lang');
    });

    it('T-L1/T-L2: 无语言 / 未知语言 → pre[data-lang="plain"]（默认 escape 块级，无 hljs 类）', () => {
        const html = TranscriptRichHtml.prepare(
            '```\nno language fence\n```\n\n```rust\nfn main() {}\n```',
        );
        // MF-1 修订：表外语言不再「故意无标签」，统一 plain 标
        expect(html.match(/<pre data-lang="plain">/g)).toHaveLength(2);
        expect(html).not.toMatch(/<pre data-lang="(?:rust|ts)"/);
        expect(html).not.toContain('hljs');
        expect(html).toContain('no language fence');
        // rust fence 走默认 renderer：language-rust 类原样、无 hljs 附加
        expect(html).toContain('language-rust');
    });

    it('T-L3: 4 空格缩进块 → pre[data-lang="plain"] + 复制按钮 span.code-copy', () => {
        const html = TranscriptRichHtml.prepare('正文\n\n    indented line one\n    indented line two');
        // 默认 renderer 只出裸 <pre><code>，缩进块无 info 串、不走 normalizeFenceLang
        expect(html).toContain('<pre data-lang="plain">');
        expect(html).toContain('<span class="code-copy"></span><code>indented line one');
        expect(html).toContain('indented line two');
        expect(html).not.toContain('language-');
        // 缩进块与 fence 未高亮分支的转义同源：< / > 不反射成标签
        // （& 经出口 decode 回解为 &，lt/gt 存活——与 fence 未高亮分支同一条 decode 出口）
        const escaped = TranscriptRichHtml.prepare('    a < b && c > d');
        expect(escaped).toContain('a &lt; b && c &gt; d');
        expect(escaped).not.toContain('a < b');
    });

    it('T-CB9: CSS 含 pre 块级 / pre code 重置 / data-lang::before / 两套 .hljs-*', () => {
        const css = RichContentStyles.buildCssRules(['.bubble.rich']);
        expect(css).toMatch(/\.bubble\.rich pre \{[^}]*border:/s);
        expect(css).toMatch(/\.bubble\.rich pre \{[^}]*padding:/s);
        expect(css).toMatch(/\.bubble\.rich pre \{[^}]*border-radius:/s);
        expect(css).toMatch(/\.bubble\.rich pre \{[^}]*background:/s);
        // pre code 重置：透明背景、零 padding
        expect(css).toMatch(
            /\.bubble\.rich pre code \{[^}]*background: transparent;[^}]*padding: 0;/s,
        );
        expect(css).toContain('pre[data-lang]::before');
        expect(css).toContain('content: attr(data-lang)');
        // 两套 token：默认亮色 + html[data-nm-mode="dark"] 暗色覆盖
        expect(css).toMatch(/^\s*\.hljs-keyword \{ color: #cf222e; \}/m);
        expect(css).toMatch(
            /^\s*html\[data-nm-mode="dark"\] \.hljs-keyword \{ color: #ff7b72; \}/m,
        );
        expect(css.match(/html\[data-nm-mode="dark"\] \.hljs-/g)?.length).toBe(11);
    });

    it('T-CB10: 横滚落在内层 code 上，基底 pre 仍折行', () => {
        // 剥掉注释后断言规则本体（注释里提到 overflow-x:auto，全量匹配会误伤）
        const css = RichContentStyles.buildCssRules(['.bubble.rich']).replace(
            /\/\*[\s\S]*?\*\//g,
            '',
        );
        const preRule = css.match(/\.bubble\.rich pre \{[^}]*\}/s)?.[0] ?? '';
        expect(preRule).toContain('white-space: pre-wrap');
        expect(preRule).toContain('overflow-x: visible');
        expect(preRule).not.toContain('overflow-x: auto');
        const scrolledRule =
            css.match(/\.bubble\.rich pre\[data-lang\] > code \{[^}]*\}/s)?.[0] ?? '';
        expect(scrolledRule).toContain('white-space: pre;');
        expect(scrolledRule).toContain('overflow-x: auto');
        expect(scrolledRule).toContain('overflow-y: hidden');
    });

    it('T-CB18: 表格被包进 div.table-wrap（横滚外壳），且 sanitize 不剥 div/class', () => {
        const html = TranscriptRichHtml.prepare(
            '| 列一 | 列二 |\n|---|---|\n| 1 | 2 |',
        );
        expect(html).toContain('<div class="table-wrap"><table>');
        expect(html).toContain('</table></div>');
    });

    it('T-CB16: 高亮/纯文本块带复制按钮 span.code-copy，mermaid 块无（零 DOM 文本）', () => {
        const html = TranscriptRichHtml.prepare(
            '```ts\nconst a = 1;\n```\n\n```\nplain fence\n```\n\n```mermaid\nflowchart TD\n```',
        );
        expect(html.match(/<span class="code-copy"><\/span>/g)).toHaveLength(2);
        // mermaid 不是普通代码块：其 pre 不含复制按钮（与 desktop MermaidBlock 口径对齐，MF-11）
        const mermaidPre =
            html.match(/<pre><code class="language-mermaid">[\s\S]*?<\/pre>/)?.[0] ??
            '';
        expect(mermaidPre).not.toBe('');
        expect(mermaidPre).not.toContain('code-copy');
        // 按钮是空 span：label 走 CSS 伪元素，不进 textContent（批注文本流零偏移）
        expect(html).not.toContain('>复制<');
    });

    it('T-CB17: CSS 含 .code-copy 规则（伪元素 label + copied 态 + pre 定位容器）', () => {
        const css = RichContentStyles.buildCssRules(['.bubble.rich']);
        expect(css).toMatch(/\.bubble\.rich pre \{[^}]*position: relative;/s);
        expect(css).toMatch(
            /\.bubble\.rich pre > \.code-copy \{[^}]*position: absolute;/s,
        );
        // 伪元素规则里每个选择器都必须自带 ::after——`${list}::after` 只给最后一项挂伪元素，
        // 其余项 content 落在元素本身不生效（chat 气泡只剩空壳小长条的回归）
        const copyLabelSelectors =
            css.match(/([^{}]*?)\{ content: '复制'; \}/)?.[1] ?? '';
        expect(copyLabelSelectors).not.toBe('');
        expect(
            copyLabelSelectors
                .split(',')
                .every(sel => sel.trim().endsWith('::after')),
        ).toBe(true);
        expect(css).toContain('.code-copy.copied::after');
        expect(css).toContain("content: '已复制'");
    });

    it('T-CB13: normalizeFenceLang 归一化表（双端同表契约）', () => {
        expect(HighlightCode.normalizeFenceLang('ts')).toBe('typescript');
        expect(HighlightCode.normalizeFenceLang('tsx')).toBe('typescript');
        expect(HighlightCode.normalizeFenceLang('js')).toBe('javascript');
        expect(HighlightCode.normalizeFenceLang('jsx')).toBe('javascript');
        expect(HighlightCode.normalizeFenceLang('py')).toBe('python');
        expect(HighlightCode.normalizeFenceLang('sh')).toBe('bash');
        expect(HighlightCode.normalizeFenceLang('shell')).toBe('bash');
        expect(HighlightCode.normalizeFenceLang('zsh')).toBe('bash');
        expect(HighlightCode.normalizeFenceLang('yml')).toBe('yaml');
        expect(HighlightCode.normalizeFenceLang('html')).toBe('html');
        expect(HighlightCode.normalizeFenceLang('TypeScript')).toBe('typescript');
        expect(HighlightCode.normalizeFenceLang('rust')).toBeNull();
        expect(HighlightCode.normalizeFenceLang('')).toBeNull();
        expect(HighlightCode.normalizeFenceLang(null)).toBeNull();
    });

    it('T-CB13: 统一样例 → data-lang 集合与 token 类名并集与 desktop 一致', () => {
        const html = TranscriptRichHtml.prepare(UNIFIED_SAMPLE);
        expect(collectDataLangs(html)).toEqual(UNIFIED_DATA_LANGS);
        expect(collectTokenClasses(html)).toEqual(UNIFIED_TOKEN_CLASSES);
        // shell 块经 LANG_ALIAS 归一化高亮为 bash
        expect(html).toContain('data-lang="bash"');
        // mermaid 块 class 保留、无高亮污染
        expect(html).toContain('language-mermaid');
    });

    it('T-L2/T-CB13: 表外内置别名 mjs/cjs → 高亮但语言标回落 plain（MF-1 修订，双端一致，与 desktop 同一判定）', () => {
        const html = TranscriptRichHtml.prepare(
            '```mjs\nimport { readFile } from "node:fs/promises";\n```\n\n```cjs\nconst { readFile } = require("node:fs");\n```',
        );
        // hljs 语言模块内置别名随注册进入注册表：命中即高亮（与 desktop rehype-highlight 同源）
        expect(html).toContain('language-mjs');
        expect(html).toContain('language-cjs');
        expect(html).toMatch(/<span class="hljs-keyword">/);
        expect(html).toMatch(/<span class="hljs-string">/);
        // 归一化表未命中 → 不出表内语言标签，但按契约回落 plain 标（高亮行为不变）
        expect(html).not.toContain('data-lang="mjs"');
        expect(html).not.toContain('data-lang="cjs"');
        expect(html.match(/<pre data-lang="plain">/g)).toHaveLength(2);
    });

    it('MF-2: 表 key 含特殊字符时 rawLang 经 escapeHtml 拼接，无标签注入向量', () => {
        // 模拟未来往归一化表引入含特殊字符的 key（当前表 key 恒为字母数字，
        // 不变式一旦被破坏，转义是 sanitize 之前的第一道防线）
        (LANG_ALIAS as Record<string, string>)['x"y'] = 'typescript';
        (LANG_ALIAS as Record<string, string>)['a<b&c'] = 'typescript';
        try {
            const html = TranscriptRichHtml.prepare(
                '```x"y\nconst a = 1;\n```\n\n```a<b&c\nconst b = 2;\n```',
            );
            // 尖括号/引号经 escapeHtml 后进入 sanitize；出口 decode 只回解 quot/amp，
            // lt/gt 存活——无裸 < > 反射、不产生新标签
            expect(html).toContain('language-a&lt;b');
            expect(html).not.toContain('language-a<b');
            expect(html).not.toContain('language-a>b');
            expect(html).not.toMatch(/<span[^>]*on\w+/i);
        } finally {
            delete (LANG_ALIAS as Record<string, string>)['x"y'];
            delete (LANG_ALIAS as Record<string, string>)['a<b&c'];
        }
    });

    it('T-CB12: RN 回退路径维持纯文本——超长/rn 引擎只渲染 Text，无 pre/code/HTML', () => {
        const long = 'a'.repeat(RICH_CONTENT_MAX_CHARS + 1);
        let renderer: ReactTestRenderer;
        act(() => {
            renderer = create(
                <RichContentBody content={long} />,
            );
        });
        const json = renderer!.toJSON()!;
        const texts: string[] = [];
        const nodeTypes = new Set<string>();
        const walk = (node: unknown): void => {
            if (Array.isArray(node)) {
                node.forEach(walk);
                return;
            }
            if (node && typeof node === 'object') {
                const n = node as {type?: string; children?: unknown[]};
                if (n.type) {
                    nodeTypes.add(n.type);
                }
                if (n.type === 'Text' && Array.isArray(n.children)) {
                    texts.push(n.children.join(''));
                }
                walk(n.children);
            }
        };
        walk(json);
        // 只允许 View 容器 + Text 内容：无 pre/code/HTML 渲染载体
        expect([...nodeTypes].sort()).toEqual(['Text', 'View']);
        // 源码原样展示 + 超长提示
        expect(texts[0]).toBe(long);
        expect(texts.some(t => t.includes('内容过长'))).toBe(true);

        // 普通长度：仅源码 Text，无提示
        let plain: ReactTestRenderer;
        act(() => {
            plain = create(
                <RichContentBody
                    content={'```ts\nconst a = 1;\n```'}
                />,
            );
        });
        const plainJson = plain!.toJSON()!;
        const plainTexts: string[] = [];
        const walkPlain = (node: unknown): void => {
            if (Array.isArray(node)) {
                node.forEach(walkPlain);
                return;
            }
            if (node && typeof node === 'object') {
                const n = node as {type?: string; children?: unknown[]};
                if (n.type === 'Text' && Array.isArray(n.children)) {
                    plainTexts.push(n.children.join(''));
                }
                walkPlain(n.children);
            }
        };
        walkPlain(plainJson);
        expect(plainTexts).toEqual(['```ts\nconst a = 1;\n```']);
        expect(plainTexts.join('')).not.toContain('内容过长');
    });
});

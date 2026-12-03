/**
 * 设置域文案静态守卫：注释之外不许出现中日韩文字。
 *
 * 用户可见文案一律走 i18n（coreT / settingsTranslator），源码里直接写中文会绕过 catalog。
 * 范围 = lib/service/** 与 chat-sessions-static-guard 的 SETTINGS_SOURCES 清单（读源文件取，不复制常量）
 * 加本轮点名的三个页面文件。注释用 TypeScript AST 剥掉，字符串里的 `//`、模板串、正则字面量不会被误当注释。
 */
import {existsSync, readFileSync, readdirSync, statSync} from 'fs';
import {join, relative, sep} from 'path';
import {describe, expect, it} from '@jest/globals';

const MOBILE_ROOT = join(__dirname, '..');
const SRC = join(MOBILE_ROOT, 'src');
const SCAN_SKIP = new Set(['node_modules', 'webview-dist', 'android', 'ios', 'build']);
const CJK = /[\u3400-\u9fff\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af]/;
const JSX_COMMENT = /\{\/\*[\s\S]*?\*\/\}/g;
const ts = require('../../../node_modules/typescript') as typeof import('typescript');

const PAGE_SOURCES = ['screens/stack/AgentEditorScreen.tsx', 'screens/stack/FileEditorScreen.tsx', 'components/provider/ProviderForm.tsx'];

/** 豁免：文件 → 行内含即豁免的片段。每条写明为什么这里的中文字符串不进用户界面。 */
const EXEMPTIONS = new Map<string, string[]>([
    // AssertionError 不变量文案：应用启动装配错误的编程期诊断。
    ['src/lib/service/services.ts', ['Services 未注入：']],
    // assert 不变量文案。
    ['src/lib/service/storage/storage.service.ts', ['run 未接入取消来源']],
    // 开发日志（log.warn），不进 toast。
    ['src/screens/stack/McpServerDetailScreen.tsx', ['意外中止']],
    ['src/screens/stack/McpServersScreen.tsx', ['意外中止']],
]);

function collectFiles(dir: string, acc: string[] = []): string[] {
    for (const name of readdirSync(dir)) {
        if (SCAN_SKIP.has(name)) continue;
        const full = join(dir, name);
        if (statSync(full).isDirectory()) {
            collectFiles(full, acc);
        } else if (/\.(ts|tsx)$/.test(name)) {
            acc.push(full);
        }
    }
    return acc;
}

/** 绝对路径 → 相对 apps/mobile 的 POSIX 路径。 */
function toMobileRel(full: string): string {
    return relative(MOBILE_ROOT, full).split(sep).join('/');
}

/** 从 chat-sessions-static-guard 的源文件里取 SETTINGS_SOURCES 的字符串字面量（不复制常量）。 */
function readSettingsSources(): string[] {
    const text = readFileSync(join(MOBILE_ROOT, '__tests__/chat-sessions-static-guard.test.ts'), 'utf8');
    const block = /const SETTINGS_SOURCES = \[([\s\S]*?)\];/.exec(text)?.[1] ?? '';
    return [...block.matchAll(/'([^']+)'/g)].map(match => match[1]);
}

function scanSources(): string[] {
    const files = collectFiles(join(SRC, 'lib', 'service'));
    for (const rel of [...readSettingsSources(), ...PAGE_SOURCES]) {
        const full = join(SRC, rel);
        if (existsSync(full)) files.push(full);
    }
    return files;
}

/** 返回 `文件:行号:片段`；注释（行 / 块 / JSX 注释）不计。 */
function findCjk(sourceText: string, file: string): string[] {
    const sf = ts.createSourceFile(file, sourceText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const hits: string[] = [];
    const report = (start: number, body: string) => hits.push(`${file}:${sf.getLineAndCharacterOfPosition(start).line + 1}:${body.trim().slice(0, 60)}`);
    const visit = (node: ts.Node) => {
        // `/** */` 文档注释在语法树里是独立的 JSDocComment 节点，不是 MultiLineCommentTrivia。
        if (node.kind === ts.SyntaxKind.SingleLineCommentTrivia || node.kind === ts.SyntaxKind.MultiLineCommentTrivia || ts.isJSDoc(node)) return;
        const isLeaf = node.getChildCount(sf) === 0;
        if (node.kind === ts.SyntaxKind.JsxText) {
            const body = sourceText.slice(node.getStart(sf), node.getEnd()).replace(JSX_COMMENT, '');
            if (CJK.test(body)) report(node.getStart(sf), body);
            return;
        }
        if (isLeaf) {
            const body = sourceText.slice(node.getStart(sf), node.getEnd());
            if (CJK.test(body)) report(node.getStart(sf), body);
            return;
        }
        for (const child of node.getChildren(sf)) visit(child);
    };
    visit(sf);
    return hits;
}

describe('设置域源码注释之外不出现中日韩文字', () => {
    it('lib/service、设置页清单与三个页面文件剥离注释后没有中日韩文字', () => {
        const remaining = scanSources().flatMap(full => {
            const text = readFileSync(full, 'utf8');
            const rel = toMobileRel(full);
            const allowed = EXEMPTIONS.get(rel) ?? [];
            const lines = text.split(/\r?\n/);
            return findCjk(text, rel).filter(hit => {
                const lineNo = Number(/^[^:]*:(\d+):/.exec(hit)![1]);
                const line = lines[lineNo - 1] ?? '';
                return !allowed.some(fragment => line.includes(fragment));
            });
        });
        expect(remaining).toEqual([]);
    });

    it('每条豁免都真实命中一处，过期登记要删', () => {
        const unused = [...EXEMPTIONS].flatMap(([rel, fragments]) => {
            const full = join(MOBILE_ROOT, rel);
            if (!existsSync(full)) return [`${rel}: 文件不存在`];
            const lines = readFileSync(full, 'utf8').split(/\r?\n/);
            const hitLines = findCjk(readFileSync(full, 'utf8'), rel).map(hit => Number(/^[^:]*:(\d+):/.exec(hit)![1]));
            return fragments.filter(fragment => !hitLines.some(lineNo => lines[lineNo - 1]?.includes(fragment))).map(fragment => `${rel}: ${fragment}`);
        });
        expect(unused).toEqual([]);
    });

    it('剥离函数放过三种注释、只命中字符串里的中文', () => {
        const sample = [
            '// 中文',
            'const block = 1; /* 中文 */',
            'const jsx = <Text>{/* 中文 */}ok</Text>;',
            "const url = 'https://x//path';",
            'const value = \'中文\';',
        ].join('\n');
        expect(findCjk(sample, 'sample.tsx').filter(hit => !hit.startsWith('sample.tsx:5:'))).toEqual([]);
        expect(findCjk(sample, 'sample.tsx')).toHaveLength(1);
    });
});

/**
 * 设置域文案静态守卫：注释之外不许出现中日韩文字。
 *
 * 用户可见文案一律走 i18n（coreT / settingsTranslator），源码里直接写中文会绕过 catalog。
 * 范围 = src/ui、src/lib、src/screens 整目录，加 src/components 下设置相关的子目录（SCAN_DIRS）。
 * 注释用 TypeScript AST 剥掉，字符串里的 `//`、模板串、正则字面量不会被误当注释。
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

/** 整目录直扫的根；components 只扫设置相关的子目录（components/batch 已随 ui/batch 收口整目录退役删除）。 */
const SCAN_DIRS = ['ui', 'lib', 'screens', 'components/agent', 'components/provider', 'components/skills', 'components/update', 'components/form', 'components/chrome', 'components/ui', 'components/common', 'components/prompt', 'hooks', 'shell'];

type Hit = {line: number; text: string};

/** 豁免：文件 → 命中的叶子节点全文含即豁免的片段。每条写明为什么这里的中文字符串不进用户界面。 */
const EXEMPTIONS = new Map<string, string[]>([
    // AssertionError 不变量文案：应用启动装配错误的编程期诊断。
    ['src/lib/service/services.ts', ['Services 未注入：']],
    // assert 不变量文案。
    ['src/lib/service/storage/storage.service.ts', ['run 未接入取消来源']],
    // 开发日志（log.warn），不进 toast。
    ['src/screens/stack/McpServerDetailScreen.tsx', ['意外中止']],
    ['src/screens/stack/McpServersScreen.tsx', ['意外中止']],
    // assert 不变量文案。
    ['src/lib/components/chat/ChatTabProvider.tsx', ['useChatTabContext 须在 ChatTabProvider 内使用']],
    ['src/lib/repository/repositories.ts', ['Repositories 未注入']],
]);

function collectFiles(dir: string, acc: string[] = []): string[] {
    if (!existsSync(dir)) return acc;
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

function scanSources(): string[] {
    return SCAN_DIRS.flatMap(dir => collectFiles(join(SRC, dir)));
}

/** 返回命中的 `{行号, 叶子节点全文}`；注释（行 / 块 / JSX 注释）不计，全文不截断。 */
function findCjk(sourceText: string, file: string): Hit[] {
    const sf = ts.createSourceFile(file, sourceText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const hits: Hit[] = [];
    const report = (start: number, text: string) => hits.push({line: sf.getLineAndCharacterOfPosition(start).line + 1, text});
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

const hitsOf = (rel: string): Hit[] => findCjk(readFileSync(join(MOBILE_ROOT, rel), 'utf8'), rel);

describe('设置域源码注释之外不出现中日韩文字', () => {
    it('扫描清单非空且含预期条目', () => {
        // 扫描目录都得真实存在：目录被改名/删除时这里报警，而不是扫描静默缩水。
        for (const dir of SCAN_DIRS) {
            expect(existsSync(join(SRC, dir))).toBe(true);
        }
        const files = scanSources().map(toMobileRel);
        expect(files.length).toBeGreaterThan(150);
        for (const expected of ['src/ui/preference-row/PreferenceRow.tsx', 'src/ui/icons/line-icons.tsx', 'src/screens/tabs/ProfileTabScreen.tsx', 'src/screens/stack/ProvidersScreen.tsx', 'src/screens/stack/AboutScreen.tsx', 'src/lib/screens/appearance/ThemePickerScreen.tsx', 'src/components/provider/ProviderConfigForm.tsx']) {
            expect(files).toContain(expected);
        }
    });

    it('src/ui、src/lib、src/screens 与 components 的设置子目录剥离注释后没有中日韩文字', () => {
        const remaining = scanSources().flatMap(full => {
            const rel = toMobileRel(full);
            const allowed = EXEMPTIONS.get(rel) ?? [];
            return findCjk(readFileSync(full, 'utf8'), rel).filter(hit => !allowed.some(fragment => hit.text.includes(fragment))).map(hit => `${rel}:${hit.line}:${hit.text}`);
        });
        expect(remaining).toEqual([]);
    });

    it('每条豁免都真实命中一处，过期登记要删', () => {
        const unused = [...EXEMPTIONS].flatMap(([rel, fragments]) => {
            if (!existsSync(join(MOBILE_ROOT, rel))) return [`${rel}: 文件不存在`];
            const hits = hitsOf(rel);
            return fragments.filter(fragment => !hits.some(hit => hit.text.includes(fragment))).map(fragment => `${rel}: ${fragment}`);
        });
        expect(unused).toEqual([]);
    });

    it('豁免按叶子节点全文的片段匹配，不按整行', () => {
        const sample = 'const a = "Services 未注入：x";\nconst b = "Services 未注入".length;';
        expect(findCjk(sample, 'sample.ts').map(hit => hit.line)).toEqual([1, 2]);
        expect(findCjk(sample, 'sample.ts').filter(hit => !hit.text.includes('Services 未注入：')).map(hit => hit.line)).toEqual([2]);
    });

    it('剥离函数放过三种注释、只命中字符串里的中文', () => {
        const sample = [
            '// 中文',
            'const block = 1; /* 中文 */',
            'const jsx = <Text>{/* 中文 */}ok</Text>;',
            "const url = 'https://x//path';",
            'const value = \'中文\';',
        ].join('\n');
        expect(findCjk(sample, 'sample.tsx').filter(hit => hit.line !== 5)).toEqual([]);
        expect(findCjk(sample, 'sample.tsx')).toEqual([{line: 5, text: "'中文'"}]);
    });
});

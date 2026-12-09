/**
 * 设置域文案静态守卫：注释之外不许出现中日韩文字。
 *
 * 用户可见文案一律走 i18n（coreT / settingsTranslator），源码里直接写中文会绕过 catalog。
 * 范围 = src/ui、src/lib、src/shell 整目录 + 二次归位后的 src/screens、src/components、
 * src/bootstrap 三个顶层目录（2026-12 二次归位后界面层住 src 顶层，整目录直扫已覆盖）。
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

/** 整目录直扫的根（二次归位后界面层住 src 顶层：screens、components、bootstrap 与 lib/、ui/、shell/ 并扫）。 */
const SCAN_DIRS = ['ui', 'lib', 'shell', 'screens', 'components', 'bootstrap'];

type Hit = {line: number; text: string};

/** 豁免：文件 → 命中的叶子节点全文含即豁免的片段。每条写明为什么这里的中文字符串不进用户界面。 */
const EXEMPTIONS = new Map<string, string[]>([
    // AssertionError 不变量文案：应用启动装配错误的编程期诊断。
    ['src/lib/service/services.ts', ['Services 未注入：']],
    // AssertionError 不变量文案：登记表取件的装配诊断（未登记就取件 / 行工厂构造期互读成环），
    // 与 services.ts 同口径，DI 登记表上线随取件点迁移进入扫描面。
    ['src/lib/service/registry.ts', ['Services 登记行构造期互读/自读：', 'Services 未登记：']],
    // assert 不变量文案。
    ['src/lib/service/storage/impl/storage.service.ts', ['run 未接入取消来源']],
    // 平台边界 / 编程期诊断（db 三件随二次归位进 lib/infra/db 后进入扫描面；
    // 纯搬迁不改文案，编程期诊断经错误边界展示，不进常规文案）。
    ['src/lib/infra/db/connection.ts', ['} 失败`', '数据库导出失败：有其他操作正在读取数据库，WAL 未截断，请稍后重试']],
    ['src/lib/infra/db/db-file-path.ts', ['无法定位应用数据库目录']],
    // 开发日志（log.warn），不进 toast。
    ['src/screens/mcp/McpServerDetailScreen.tsx', ['意外中止']],
    ['src/screens/mcp/McpServersScreen.tsx', ['意外中止']],
    // assert 不变量文案。
    ['src/components/chat/ChatTabProvider.tsx', ['useChatTabContext 须在 ChatTabProvider 内使用']],
    ['src/lib/repository/repositories.ts', ['Repositories 未注入']],
    // AssertionError 不变量文案：仓储工厂无 runtime 回退的取件诊断（NOT_PROVIDED 同串复用于
    // vfs / vfsIo / appearancePref 三个回退 getter），与 repositories.ts 同口径随 DI 整改进扫描面。
    ['src/lib/repository/repository-factory.ts', ['Repositories 未注入：']],
    // hook 契约护栏（渲染期抛给错误边界的编程错误诊断），同 ChatTabProvider 口径。
    ['src/components/context/ChatTabNavContext.tsx', ['useChatTabNavigation 须在 ChatTabNavigationProvider 内使用']],
    // 平台边界 throw（react-native-blob-util / 仅 android·ios 有 WebView 资产布局）：
    // 装配期编程诊断，经错误边界展示，不进常规文案。
    ['src/lib/utils/webview-asset-uri.ts', ['react-native-blob-util.fs.dirs 不可用', '无法解析 iOS MainBundleDir，WebView 资产 URI 不可用（请确认 react-native-blob-util 已链接）', 'WebView 资产 URI 不支持平台: ${', 'WebView 资产目录 URI 不支持平台: ${']],
    // 降级告警走 log.warn（logcat 诊断），不进 toast。
    ['src/lib/service/mcp/impl/mcp-runtime.service.ts', ['MCP 配置读取失败，按空镜像降级: ${']],
    // 平台不支持加密存储驱动的编程期诊断。
    ['src/lib/utils/mobile-sksp.ts', ['当前平台（${', '）暂不支持加密存储驱动`']],
    // LLM 传输装配的开发日志（log.info / log.warn），logcat 诊断不进 toast。
    ['src/lib/utils/setup-llm-fetch.ts', ['native SSE transport 注册结果: 成功(registered)', 'native SSE transport 注册结果: 失败(isAvailable=false, methodFace=${', 'LlmSseNative request 底座不可用，非流式请求回落 globalThis.fetch']],
    // runtime 重建的 reject 文案：经错误屏 / 失败 toast 展示的存量文案（目录归位前的
    // src/runtime 不在扫描面，纯搬迁不改文案，i18n 化随装配收口另做）。
    // mobile-boundary 片1：取消 reject 文案随装配整段迁入 bootstrap/app-entry，登记随迁。
    ['src/components/app/novel-master-context.tsx', ['重建 runtime 超时，请重试']],
    ['src/bootstrap/app-entry.ts', ['重建 runtime 已取消，请重试']],
    // assert 不变量文案（RuntimeHolder 的装配诊断，与 services / repositories 同口径；
    // mobile-boundary 片6：holder 随 lib 取 runtime 的基础设施定性搬 lib/service，登记随迁）。
    ['src/lib/service/runtime-holder.ts', ['RuntimeHolder 未注入：']],
    // 会话默认名「新会话N」的取值本体（命名前缀常量与解析正则），非界面文案。
    ['src/lib/logic/chat/session-default-title.ts', ['新会话']],
    // runtime 未就绪的 toast 存量文案（组件分拣把文件搬进 lib 后进入扫描面；
    // 纯搬迁不改文案，i18n 化随聊天页收口另做）。
    ['src/lib/hooks/chat/useChatComposerController.ts', ['运行时尚未就绪，请稍后重试']],
    // assert 不变量 / 平台边界 throw（段三把 services/ 并进 lib/service 后进入扫描面；
    // 纯搬迁不改文案，编程期诊断经错误边界展示，不进常规文案）。
    ['src/lib/service/chat/impl/prompt-preview.service.ts', ['prompt preview 未传 shouldBail，弃权不应出现']],
    ['src/lib/logic/mcp/mcp-request-adapter.ts', ['mcp-request 仅支持 GET/POST（收到 ${']],
    ['src/lib/utils/llm-native-fetch-shim.ts', ['llm-native-fetch 仅支持 GET/POST 非流式请求（收到 ${', 'llm-native-fetch 仅支持 string body（收到 ${']],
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
    // ScriptKind 按扩展名选：.ts 按 TS 解析。此前一律 TSX 会让 .ts 文件里的
    // `arm: <T>(slot…)` 箭头泛型被当成 JSX 元素，注释随之漏成命中（2026-12 目录归位
    // 把 reboot-waiter 这类泛型工具搬进 lib 后暴露）。
    const sf = ts.createSourceFile(file, sourceText, ts.ScriptTarget.Latest, true, file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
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
        for (const expected of ['src/ui/preference-row/PreferenceRow.tsx', 'src/ui/icons/line-icons.tsx', 'src/screens/profile/ProfileTabScreen.tsx', 'src/screens/providers/ProvidersScreen.tsx', 'src/screens/about/AboutScreen.tsx', 'src/screens/appearance/ThemePickerScreen.tsx', 'src/components/provider/ProviderConfigForm.tsx']) {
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

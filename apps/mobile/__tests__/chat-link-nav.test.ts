/**
 * T-L5：mobile 聊天链接路由测试（chat-link-file-nav）。
 *
 * 分级（tests/G-3）：
 * - 第一段行为级：resolveChatLinkIntent 为纯依赖注入函数，stub vfs 直测
 *   （识别→探测顺序→意图），http(s)/mailto 与目录不命中均在覆盖内；
 *   统一路径模型（Step 15）：deps 收单树 vfs + 会话/项目两个 workplace 根，
 *   探测按根前缀拼绝对路径，命中意图携带树内绝对路径；
 * - 第二段源码契约：openChatLink（useChatTabScope）与 SubagentSessionScreen
 *   的意图执行接线跨 WebView/导航边界，TestRenderer 触达成本高，按
 *   message-menu-entry 先例保留源码断言（子会话 parentSessionId 口径双钉）。
 */
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {AppError, Result} from '@novel-master/core/common';
import type {VfsEntryMeta} from '@novel-master/core/model/vfs';
import {type ChatLinkProbeVfs, ChatLinkNav} from '@/lib/logic/chat/chat-link-nav'
// 对象装配改道（原核心包出口单例 ChatParts 随「两端不引核心包实例」退役）：
// 直测注入核心登记表 chatParts 常驻行实例（成员逐字同参）。
import {CoreServices} from '@novel-master/core/registry'

const rnSrc = (rel: string) =>
    readFileSync(join(__dirname, '../src', rel), 'utf8');

/** 会话/项目两个 workplace 根（测试口径：/projects/p1/…）。 */
const SESSION_ROOT = '/projects/p1/sessions/s1/workplace';
const PROJECT_ROOT = '/projects/p1/workplace';

/** 单层 ls stub：entries 形如 {path, kind}（树内绝对路径）；throwDirs 列举会报错的目录。 */
function makeVfs(
    entries: ReadonlyArray<{path: string; kind: 'file' | 'directory'}>,
    throwDirs: string[] = [],
): ChatLinkProbeVfs & {ls: jest.Mock} {
    const metaOf = (entry: {path: string; kind: 'file' | 'directory'}): VfsEntryMeta => {
        if (entry.kind === 'file') {
            return {path: entry.path, kind: 'file', mtimeMs: 0, version: 0, rule: {kind: 'file', inclusionMode: 'auto'}};
        }
        return {path: entry.path, kind: 'directory', mtimeMs: 0, version: 0, rule: {kind: 'directory', enabled: true, sortField: 'name', sortOrder: 'asc', headCount: 0, tailCount: 1000, fillPolicy: 'header'}};
    };
    const impl = {
        ls: jest.fn(async (dir: string): Promise<Result<VfsEntryMeta[], AppError>> => {
            if (throwDirs.includes(dir)) {
                // 错误通道迁移四期：ls 已知失败走 Result.err（不再 throw）。
                return Result.err(new AppError('VFS_NOT_FOUND', {path: dir}));
            }
            return Result.ok(entries.filter(e => e.path.startsWith(`${dir === '/' ? '' : dir}/`)).map(metaOf));
        }),
    };
    return impl;
}

describe('resolveChatLinkIntent (T-L5 行为)', () => {
    it('会话工作区命中 → file/session 意图（绝对路径），且不再探 project 根', async () => {
        const vfs = makeVfs([{path: `${SESSION_ROOT}/续写/chapter.md`, kind: 'file'}]);
        const intent = await ChatLinkNav.resolveChatLinkIntent('%E7%BB%AD%E5%86%99/chapter.md', {
            parts: CoreServices.get('chatPartsService'),
            vfs,
            sessionRoot: SESSION_ROOT,
            projectRoot: PROJECT_ROOT,
        });
        expect(intent).toEqual({
            kind: 'file',
            scope: 'session',
            path: `${SESSION_ROOT}/续写/chapter.md`,
        });
        // ls 探测的是父目录（单层、非递归）
        expect(vfs.ls).toHaveBeenCalledWith(`${SESSION_ROOT}/续写`);
    });

    it('仅项目工作区命中 → file/project 意图', async () => {
        const vfs = makeVfs([{path: `${PROJECT_ROOT}/notes/a.md`, kind: 'file'}]);
        const intent = await ChatLinkNav.resolveChatLinkIntent('notes/a.md', {
            parts: CoreServices.get('chatPartsService'),
            vfs,
            sessionRoot: SESSION_ROOT,
            projectRoot: PROJECT_ROOT,
        });
        expect(intent).toEqual({kind: 'file', scope: 'project', path: `${PROJECT_ROOT}/notes/a.md`});
    });

    it('双未命中 → not-found（调用方弹「路径不存在」提示）', async () => {
        const intent = await ChatLinkNav.resolveChatLinkIntent('missing.md', {
            parts: CoreServices.get('chatPartsService'),
            vfs: makeVfs([]),
            sessionRoot: SESSION_ROOT,
            projectRoot: PROJECT_ROOT,
        });
        expect(intent).toEqual({kind: 'not-found', path: '/missing.md'});
    });

    it('http(s) → external，不触发任何 vfs 探测', async () => {
        const vfs = makeVfs([]);
        const http = await ChatLinkNav.resolveChatLinkIntent('http://example.com/x', {
            parts: CoreServices.get('chatPartsService'),
            vfs,
            sessionRoot: SESSION_ROOT,
            projectRoot: PROJECT_ROOT,
        });
        expect(http).toEqual({kind: 'external', url: 'http://example.com/x'});
        const https = await ChatLinkNav.resolveChatLinkIntent('https://example.com/y', {
            parts: CoreServices.get('chatPartsService'),
            vfs,
            sessionRoot: SESSION_ROOT,
            projectRoot: PROJECT_ROOT,
        });
        expect(https).toEqual({kind: 'external', url: 'https://example.com/y'});
        expect(vfs.ls).not.toHaveBeenCalled();
    });

    it('HTTP:// 大写与带空白的外链均外跳', async () => {
        const intent = await ChatLinkNav.resolveChatLinkIntent('  HTTP://Example.com  ', {
            parts: CoreServices.get('chatPartsService'),
            vfs: null,
            sessionRoot: null,
            projectRoot: null,
        });
        expect(intent).toEqual({kind: 'external', url: 'HTTP://Example.com'});
    });

    it('mailto 及其它 scheme → none（维持现状）', async () => {
        const intent = await ChatLinkNav.resolveChatLinkIntent('mailto:a@b.com', {
            parts: CoreServices.get('chatPartsService'),
            vfs: makeVfs([]),
            sessionRoot: SESSION_ROOT,
            projectRoot: PROJECT_ROOT,
        });
        expect(intent).toEqual({kind: 'none'});
    });

    it('目标存在但是目录 → 不命中 → not-found', async () => {
        const intent = await ChatLinkNav.resolveChatLinkIntent('notes', {
            parts: CoreServices.get('chatPartsService'),
            vfs: makeVfs([{path: `${SESSION_ROOT}/notes`, kind: 'directory'}]),
            sessionRoot: SESSION_ROOT,
            projectRoot: PROJECT_ROOT,
        });
        expect(intent).toEqual({kind: 'not-found', path: '/notes'});
    });

    it('会话根父目录 NOT_FOUND 按未命中，继续探项目根', async () => {
        const vfs = makeVfs([{path: `${PROJECT_ROOT}/notes/a.md`, kind: 'file'}], [`${SESSION_ROOT}/notes`]);
        const intent = await ChatLinkNav.resolveChatLinkIntent('/notes/a.md', {
            parts: CoreServices.get('chatPartsService'),
            vfs,
            sessionRoot: SESSION_ROOT,
            projectRoot: PROJECT_ROOT,
        });
        expect(intent).toEqual({kind: 'file', scope: 'project', path: `${PROJECT_ROOT}/notes/a.md`});
    });

    it('vfs 为 null（无会话上下文）不炸，直接落下一级', async () => {
        const intent = await ChatLinkNav.resolveChatLinkIntent('notes/a.md', {
            parts: CoreServices.get('chatPartsService'),
            vfs: null,
            sessionRoot: SESSION_ROOT,
            projectRoot: PROJECT_ROOT,
        });
        expect(intent).toEqual({kind: 'not-found', path: '/notes/a.md'});
    });

    it('根下文件（无目录段）探测会话根自身目录', async () => {
        const vfs = makeVfs([{path: `${SESSION_ROOT}/a.md`, kind: 'file'}]);
        const intent = await ChatLinkNav.resolveChatLinkIntent('a.md', {
            parts: CoreServices.get('chatPartsService'),
            vfs,
            sessionRoot: SESSION_ROOT,
            projectRoot: PROJECT_ROOT,
        });
        expect(intent).toEqual({kind: 'file', scope: 'session', path: `${SESSION_ROOT}/a.md`});
        expect(vfs.ls).toHaveBeenCalledWith(SESSION_ROOT);
    });

    it('锚点 + 路径混合 href：剥锚点后命中', async () => {
        const intent = await ChatLinkNav.resolveChatLinkIntent('notes/a.md#heading', {
            parts: CoreServices.get('chatPartsService'),
            vfs: makeVfs([{path: `${SESSION_ROOT}/notes/a.md`, kind: 'file'}]),
            sessionRoot: SESSION_ROOT,
            projectRoot: PROJECT_ROOT,
        });
        expect(intent).toEqual({kind: 'file', scope: 'session', path: `${SESSION_ROOT}/notes/a.md`});
    });
});

describe('openChatLink 接线源码契约 (T-L5)', () => {
    it('useChatTabScope：external 外跳、file 打开、not-found 弹「路径不存在」提示', () => {
        const src = rnSrc('lib/hooks/chat/useChatTabScope.ts');
        expect(src).toContain('resolveChatLinkIntent');
        expect(src).toMatch(/Linking\.openURL\(intent\.url\)/);
        expect(src).toMatch(/openFileEditor\(intent\.path, intent\.scope\)/);
        // 路径型链接双域未命中：弹提示（用户拍板，不再静默无动作）。
        // notFoundMessage 返回 descriptor，经 coreT 解析成中文再弹；零件收回核心后
        // 走 chat 服务行（Container.get('chat')，R9/G-B——不再直引 core/common 零件）。
        expect(src).toMatch(
            /AppToast\.show\(coreT\(Container\.get\('chat'\)\.notFoundMessage\(intent\.path\)\)\)/,
        );
        // 外跳失败静默兜底（与原导航守卫语义一致）
        expect(src).toMatch(/Linking\.openURL\(intent\.url\)\.catch\(\(\) => undefined\)/);
        expect(src).toContain('openChatLink');
        // 统一路径模型 + 手机端单服务：文件树探测直接取登记表 vfsService 行（根仍按纪律
        // 取自核心层 VfsRoots），链接探测的 sessionRoot / projectRoot 走
        // VfsRoots.sessionWorkplace / projectWorkplace（不许自拼模板）。
        expect(src).toMatch(/const vfs = Container\.get\('vfsService'\);/);
        expect(src).toMatch(/VfsRoots\.sessionWorkplace\(projectId, sessionId\)/);
        expect(src).toMatch(/VfsRoots\.projectWorkplace\(projectId\)/);
    });

    it('ChatConversationPanel：接 onLinkClick（唯一一处接线）', () => {
        const src = rnSrc('components/chat/ChatConversationPanel.tsx');
        // Step 8：原断言写的是 `onLinkClick={scope.openChatLink}`，而面板里这行一直
        // 是 `ctx.scope.…`（子组件走 ctx 直取），字面量对不上——一条一直红着的陈旧
        // 断言。同时「legacy 纯文本路不接」这半句随 legacy 转录引擎退役作废：转录面
        // 只剩统一宿主一条路径，「仅一处接线」本身就是全量口径。
        expect(src).toContain('onLinkClick={ctx.scope.openChatLink}');
        expect(src.match(/onLinkClick=/g)?.length).toBe(1);
    });

    it('SubagentSessionScreen：session 探测与打开均用 parentSessionId', () => {
        const src = rnSrc('screens/chat/SubagentSessionScreen.tsx');
        // 探测口径：session 根用父会话（子会话共享父工作区），根按编号经核心层
        // VfsRoots 取（vfs-path-interface：不自拼模板）
        expect(src).toMatch(
            /VfsRoots\.sessionWorkplace\(projectId, parentSessionId\)/,
        );
        // 未命中提示与主会话同源（AppToast + coreT 解析 descriptor；零件收回核心后走 chat 服务行，R9/G-B）
        expect(src).toMatch(
            /AppToast\.show\(coreT\(Container\.get\('chat'\)\.notFoundMessage\(intent\.path\)\)\)/,
        );
        // 打开口径：session 域 FileEditor 也用 parentSessionId（sessionId 路由参数）
        expect(src).toMatch(
            /navigate\('FileEditor', \{path: intent\.path, sessionId: parentSessionId\}\)/,
        );
        expect(src).toContain('onLinkClick={onLinkClick}');
        expect(src).toMatch(/Linking\.openURL\(intent\.url\)\.catch\(\(\) => undefined\)/);
    });
});

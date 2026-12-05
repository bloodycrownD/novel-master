/**
 * 聊天 markdown 链接的路由意图解析（mobile 主会话 / 子会话共用）。
 *
 * 职责拆分（chat-link-file-nav spec）：本文件只做「识别 → 探测 → 意图」，
 * 纯依赖注入、可导入直测；意图执行（openFileEditor / Linking 外跳）由
 * useChatTabScope.openChatLink 与 SubagentSessionScreen 各自接线完成。
 *
 * 探测原语：VfsService 无 stat、read 拉全文代价大、glob 有转义问题，
 * 故用 `list(parent)` 单层列举比对 basename——父目录不存在时 list 走
 * `Result.err`，一律按不存在处理。仅 `kind === 'file'` 命中（目录目标 no-op）。
 *
 * 统一路径模型：识别出的工作区相对路径先探会话 workplace 前缀、再探项目
 * workplace 前缀（定序不变），命中返回拼好前缀的树内绝对路径。
 *
 * @module lib/chat-link-nav
 */

import {ChatLinkResolver} from '@novel-master/core/chat';
import type {AppError, Result} from '@novel-master/core/errors';
import type {VfsListEntry} from '@novel-master/core/vfs';

/** 探测所需的最小 VFS 面（VfsService.list 的结构子集，测试可直传 stub）。 */
export type ChatLinkProbeVfs = {
    list(dir: string): Promise<Result<readonly VfsListEntry[], AppError>>;
};

/** 链接点击的执行意图：应用内打开文件 / 外跳系统浏览器 / 路径未命中 / 无动作。 */
type ChatLinkOpenIntent = {kind: 'file'; scope: 'session' | 'project'; path: string} | {kind: 'external'; url: string} | {kind: 'not-found'; path: string} | {kind: 'none'};

export const ChatLinkNav = {
    /**
   * 解析链接点击意图。
   *
   * 顺序：http(s) 直接外跳；其余交 core 单源识别（mailto 及非法形态 → none）；
   * 识别出的相对路径先探会话 workplace 前缀、再探项目 workplace 前缀（spec 定序），
   * 命中文件返回打开意图（path 已是树内绝对路径）；双未命中返回 not-found
   * （调用方弹「路径不存在」提示——用户拍板，不再静默无动作）。
   */
    resolveChatLinkIntent: async (href: string, deps: {vfs: ChatLinkProbeVfs | null; sessionRoot: string | null; projectRoot: string | null}): Promise<ChatLinkOpenIntent> => {
        const trimmed = href.trim();
        if (ChatLinkResolver.isHttp(trimmed)) {
            return {kind: 'external', url: trimmed};
        }
        // mailto 及其它 scheme、非法序列、纯锚点等均为 null → 维持现状无动作
        const target = ChatLinkResolver.resolve(trimmed);
        if (target == null) {
            return {kind: 'none'};
        }
        if (deps.sessionRoot != null && (await ChatLinkNav.probeFileIn(deps.vfs, `${deps.sessionRoot}${target}`))) {
            return {kind: 'file', scope: 'session', path: `${deps.sessionRoot}${target}`};
        }
        if (deps.projectRoot != null && (await ChatLinkNav.probeFileIn(deps.vfs, `${deps.projectRoot}${target}`))) {
            return {kind: 'file', scope: 'project', path: `${deps.projectRoot}${target}`};
        }
        return {kind: 'not-found', path: target};
    },

    /** 在单树服务上探测绝对路径是否为已存在的文件（目录不算命中）。 */
    probeFileIn: async (vfs: ChatLinkProbeVfs | null, absolutePath: string): Promise<boolean> => {
        if (vfs == null) {
            return false;
        }
        const slash = absolutePath.lastIndexOf('/');
        const parentDir = slash <= 0 ? '/' : absolutePath.slice(0, slash);
        const listed = await vfs.list(parentDir);
        if (!listed.ok) {
            // 父目录 NOT_FOUND 及一切探测失败按不存在处理
            return false;
        }
        return listed.value.some(entry => entry.path === absolutePath && entry.kind === 'file');
    },
} as const;

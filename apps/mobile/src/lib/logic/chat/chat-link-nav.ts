/**
 * 聊天 markdown 链接的路由意图解析（mobile 主会话 / 子会话共用）。
 *
 * 职责拆分（chat-link-file-nav spec）：本文件只做「识别 → 探测 → 意图」，
 * 纯依赖注入、可导入直测（链接识别/isHttp 判定经 deps.parts 注入核心
 * ChatParts 对应成员，零件本体已收回 core 内部不再直引——R9/G-B）；
 * 意图执行（openFileEditor / Linking 外跳）由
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

import {Path} from '@novel-master/core/common';
import type {ChatPartsService} from '@novel-master/core/service/chat';
import type {ChatLinkProbeVfs} from '@/lib/model/chat/chat-link-nav';

export type {ChatLinkProbeVfs} from '@/lib/model/chat/chat-link-nav';

/** 链接识别两件（经核心端口成员索引取型防漂移；调用方注入 chat 服务行/直测注入 ChatParts）。 */
type LinkParts = Pick<ChatPartsService, 'resolve' | 'isHttpLink'>;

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
    resolveChatLinkIntent: async (href: string, deps: {parts: LinkParts; vfs: ChatLinkProbeVfs | null; sessionRoot: string | null; projectRoot: string | null}): Promise<ChatLinkOpenIntent> => {
        const trimmed = href.trim();
        if (deps.parts.isHttpLink(trimmed)) {
            return {kind: 'external', url: trimmed};
        }
        // mailto 及其它 scheme、非法序列、纯锚点等均为 null → 维持现状无动作
        const target = deps.parts.resolve(trimmed);
        if (target == null) {
            return {kind: 'none'};
        }
        // 相对目标拼上候选根（核心层 Path.join，不写 `${root}${target}` 模板）：
        // 先探会话 workplace 前缀、再探项目 workplace 前缀（spec 定序）。
        const sessionPath = deps.sessionRoot == null ? null : Path.join(deps.sessionRoot, target);
        if (sessionPath?.ok && (await ChatLinkNav.probeFileIn(deps.vfs, sessionPath.value))) {
            return {kind: 'file', scope: 'session', path: sessionPath.value};
        }
        const projectPath = deps.projectRoot == null ? null : Path.join(deps.projectRoot, target);
        if (projectPath?.ok && (await ChatLinkNav.probeFileIn(deps.vfs, projectPath.value))) {
            return {kind: 'file', scope: 'project', path: projectPath.value};
        }
        return {kind: 'not-found', path: target};
    },

    /** 在单树服务上探测绝对路径是否为已存在的文件（目录不算命中）。 */
    probeFileIn: async (vfs: ChatLinkProbeVfs | null, absolutePath: string): Promise<boolean> => {
        if (vfs == null) {
            return false;
        }
        // 父目录取核心层 Path.dirname（根返回自身）；父目录不存在时 list 走
        // `Result.err`，一律按不存在处理。
        const parentDir = Path.dirname(absolutePath);
        if (!parentDir.ok) {
            return false;
        }
        const listed = await vfs.list(parentDir.value);
        if (!listed.ok) {
            return false;
        }
        return listed.value.some(entry => entry.path === absolutePath && entry.kind === 'file');
    },
} as const;

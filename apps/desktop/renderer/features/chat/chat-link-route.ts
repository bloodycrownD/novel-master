/**
 * 聊天 markdown 链接的路由意图解析（desktop renderer 侧，node:test 可直测）。
 *
 * 职责拆分（chat-link-file-nav spec）：本文件只做「识别 → 探测 → 意图」，
 * 探测通道注入（ipcVfsRead）；意图执行（selectPreviewFile / ipcAppOpenExternal）
 * 由 ShellNavProvider 接线完成。
 *
 * 统一路径模型（vfs-unified-path-rework）：链接目标是树内路径，候选根由调用方
 * 按序注入（会话 workplace → 项目 workplace → 全局 workplace），逐根拼绝对路径
 * 探测，命中即 preview 该绝对路径——原「chat/session 双域探测」随五域模型退役。
 *
 * 探测原语：ipcVfsRead 通道现成——ok 即文件存在；一切非 ok（NOT_FOUND /
 * IS_DIRECTORY 等）按未命中并留日志，继续下一根或返回 not-found（调用方弹
 * 「路径不存在」提示）。
 *
 * @module renderer/features/chat/chat-link-route
 */

import { ChatLinkResolver } from "@shared/logic/chat";
import type {
    IpcResult,
    VfsReadRequest,
    VfsReadResultDto,
} from "@shared/ipc-types";

/** 探测所需的 ipcVfsRead 面（invokeClient 同形，测试直传 stub）。 */
export type ChatLinkProbeRead = (
    req: VfsReadRequest,
) => Promise<IpcResult<VfsReadResultDto>>;

/** 链接点击的执行意图：应用内 Preview 打开 / 外部浏览器打开 / 路径未命中 / 无动作。 */
export type ChatLinkAction =
    | { kind: "preview"; path: string }
    | { kind: "external"; url: string }
    | { kind: "not-found"; path: string }
    | { kind: "none" };

/** 非侵入日志（renderer 侧 console 语义，测试可注入捕获）。 */
type ChatLinkLogger = (message: string, detail?: unknown) => void;

/** resolveChatLinkAction 的注入依赖：候选根列表（按序探测）+ VFS 探针 + 可选日志。 */
type ChatLinkDeps = {
    /** 候选根绝对路径（按序；如会话 workplace → 项目 workplace → 全局 workplace）。 */
    roots: readonly string[];
    vfsRead: ChatLinkProbeRead;
    log?: ChatLinkLogger;
};

/**
 * 解析链接点击意图。
 *
 * 顺序：http(s) → external；core 识别（mailto/非法形态/纯锚点 → none）；
 * 逐候选根拼绝对路径探测，命中即 preview；全部未命中 not-found
 * （调用方弹「路径不存在」提示——用户拍板）。
 */
export async function resolveChatLinkAction(href: string, deps: ChatLinkDeps): Promise<ChatLinkAction> {
    const log = deps.log ?? (() => undefined);
    const trimmed = href.trim();
    if (ChatLinkResolver.isHttp(trimmed)) {
        return { kind: "external", url: trimmed };
    }
    const target = ChatLinkResolver.resolve(trimmed);
    if (target == null) {
        return { kind: "none" };
    }
    for (const root of deps.roots) {
        const absolutePath = `${root}${target}`;
        const result = await deps.vfsRead({ path: absolutePath });
        if (result.ok) {
            return { kind: "preview", path: absolutePath };
        }
        log("chat link probe miss", {
            path: absolutePath,
            code: result.error.code,
        });
    }
    return { kind: "not-found", path: target };
}

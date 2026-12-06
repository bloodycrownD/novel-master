/**
 * 聊天 markdown 链接的路由意图解析（desktop renderer 侧，node:test 可直测）。
 *
 * 职责拆分（vfs-path-interface §5.4）：本文件只做「识别 → 解析 target → 意图」，
 * 意图识别留在界面（ChatLinkResolver：http 外跳、识别不出则静默）；候选根探测
 * 整条搬主进程（注入 ipcVfsResolveChatLink，候选根按会话工作区 → 项目工作区 →
 * 全局工作区在 main 侧由 VfsRoots 合成）；意图执行（selectPreviewFile /
 * ipcAppOpenExternal）由 ShellNavProvider 接线完成。
 *
 * 探测 miss（main 返回 null：全部候选根未命中，目录算未命中）→ not-found，
 * 调用方弹「路径不存在」提示；IPC 通道失败同口径按未命中（与旧 ipcVfsRead 非
 * ok 一律按 miss 的语义一致）。
 *
 * @module renderer/features/chat/chat-link-route
 */

import { ChatLinkResolver } from "@shared/logic/chat";
import type {
    IpcResult,
    VfsResolveChatLinkRequest,
    VfsResolveChatLinkResponse,
} from "@shared/ipc-types";

/** 链接点击的执行意图：应用内 Preview 打开 / 外部浏览器打开 / 路径未命中 / 无动作。 */
export type ChatLinkAction =
    | { kind: "preview"; path: string }
    | { kind: "external"; url: string }
    | { kind: "not-found"; path: string }
    | { kind: "none" };

/** 探测所需的 ipcVfsResolveChatLink 面（invokeClient 同形，测试直传 stub）。 */
export type ChatLinkProbeResolve = (
    req: VfsResolveChatLinkRequest,
) => Promise<IpcResult<VfsResolveChatLinkResponse>>;

/** resolveChatLinkAction 的注入依赖：main 侧候选根探测通道。 */
type ChatLinkDeps = {
    resolve: ChatLinkProbeResolve;
    /** 当前导航上下文：main 只对带编号的层级建候选根，缺了会话/项目根就探不到。 */
    projectId?: string;
    sessionId?: string;
};

/**
 * 解析链接点击意图。
 *
 * 顺序：http(s) → external；core 识别（mailto/非法形态/纯锚点 → none）；
 * target 交 main 探测（ipcVfsResolveChatLink），命中即 preview；未命中
 * not-found（调用方弹「路径不存在」提示——用户拍板）。
 */
export async function resolveChatLinkAction(href: string, deps: ChatLinkDeps): Promise<ChatLinkAction> {
    const trimmed = href.trim();
    if (ChatLinkResolver.isHttp(trimmed)) {
        return { kind: "external", url: trimmed };
    }
    const target = ChatLinkResolver.resolve(trimmed);
    if (target == null) {
        return { kind: "none" };
    }
    const result = await deps.resolve({
        target,
        ...(deps.projectId == null ? {} : { projectId: deps.projectId }),
        ...(deps.sessionId == null ? {} : { sessionId: deps.sessionId }),
    });
    if (!result.ok || result.data == null) {
        return { kind: "not-found", path: target };
    }
    return { kind: "preview", path: result.data.path };
}

/**
 * 聊天 markdown 链接的路由意图解析（desktop renderer 侧，node:test 可直测）。
 *
 * R9：意图三步（http 外跳判定 → 识别 → 候选根探测）单源在核心
 * `ChatParts.chatLinkRoute`，本文件只经 linkRoute 端点（nm:messages/linkRoute）
 * 调用并映射执行意图；探测 miss（not-found）的提示文案随路带 descriptor，
 * 调用方弹「路径不存在」提示；IPC 通道失败同口径按未命中（与旧 ipcVfsRead 非
 * ok 一律按 miss 的语义一致）。
 *
 * @module renderer/features/chat/chat-link-route
 */
import type { IpcResult, MessagesLinkRouteRequest } from "@shared/ipc-types";

/** linkRoute 端点响应（main 侧 ChatLinkRoute，not-found 时随路带未命中文案 descriptor）。 */
type ChatLinkRouteWire = {
    readonly kind: "external" | "none" | "preview" | "not-found";
    readonly path?: string;
    readonly notFoundDescriptor?: { readonly key: string; readonly values?: Record<string, string | number> };
};

/** 链接点击的执行意图：应用内 Preview 打开 / 外部浏览器打开 / 路径未命中 / 无动作。 */
export type ChatLinkAction =
    | { kind: "preview"; path: string }
    | { kind: "external"; url: string }
    | { kind: "not-found"; path: string; notFoundDescriptor?: ChatLinkRouteWire["notFoundDescriptor"] }
    | { kind: "none" };

/** linkRoute 端点的注入面（invokeClient 同形，测试直传 stub）。 */
export type ChatLinkRouteInvoke = (
    req: MessagesLinkRouteRequest,
) => Promise<IpcResult<ChatLinkRouteWire | null>>;

/** resolveChatLinkAction 的注入依赖：main 侧核心链接路由通道。 */
type ChatLinkDeps = {
    route: ChatLinkRouteInvoke;
    /** 当前导航上下文：main 只对带编号的层级建候选根，缺了会话/项目根就探不到。 */
    projectId?: string;
    sessionId?: string;
};

/**
 * 解析链接点击意图（R9 单源在核心：http 判定 → 识别 → 候选根探测一次 IPC）。
 *
 * external → 外部浏览器；preview → 应用内打开；not-found（含 IPC 通道失败，
 * 同旧「非 ok 一律按 miss」口径）→ 调用方弹「路径不存在」提示——用户拍板；
 * 识别不出（mailto / 非法形态 / 纯锚点）→ none，静默。
 */
export async function resolveChatLinkAction(href: string, deps: ChatLinkDeps): Promise<ChatLinkAction> {
    const trimmed = href.trim();
    const result = await deps.route({
        target: trimmed,
        ...(deps.projectId == null ? {} : { projectId: deps.projectId }),
        ...(deps.sessionId == null ? {} : { sessionId: deps.sessionId }),
    });
    if (!result.ok || result.data == null) {
        return { kind: "not-found", path: trimmed };
    }
    const route = result.data;
    if (route.kind === "external") return { kind: "external", url: trimmed };
    if (route.kind === "preview") return { kind: "preview", path: route.path ?? trimmed };
    if (route.kind === "not-found") return { kind: "not-found", path: route.path ?? trimmed, ...(route.notFoundDescriptor == null ? {} : { notFoundDescriptor: route.notFoundDescriptor }) };
    return { kind: "none" };
}

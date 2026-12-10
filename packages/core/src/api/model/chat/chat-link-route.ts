/**
 * R9 聊天链接点击意图三步的返回形状（公开类型层）。
 *
 * 编排本体 `ChatLinkRouter.route` 在
 * `internal/domain/manager/chat/chat-link-route.manager`，经
 * `ChatPartsService.chatLinkRoute` 暴露；http(s) 外跳判定另出纯展示成员
 * `ChatPartsService.isHttpLink`。
 *
 * @module api/model/chat/chat-link-route
 */

/** 链接目标原文（`<a href>` 的原始字符串，未解码）。 */
export type ChatLinkTarget = string;

/** R9 探测参与层级：会话 workplace / 项目 workplace / 全局 workplace。 */
export type ChatLinkRouteLevel = "session" | "project" | "global";

/** R9 链接路由入参：目标原文 + 会话/项目上下文 + 参与探测的层级序列（根推导与
 * 探测通道都在核心内部，service-rules spec §二 R9 定案）。 */
export type ChatLinkRouteParams = {
    readonly target: ChatLinkTarget;
    /** 会话/项目上下文（层级根的推导输入；缺层级前置条件的层按序跳过）。 */
    readonly projectId?: string;
    readonly sessionId?: string;
    /** 参与探测的层级与顺序——desktop 现行为 = 会话→项目→全局三根，mobile =
     * 会话→项目两根，两端差异原样保留（各端传自己的现值，不许归一）。 */
    readonly levels: readonly ChatLinkRouteLevel[];
};

/** 链接点击的路由意图：外跳 / 无动作 / 应用内打开 / 路径未命中。 */
export type ChatLinkRoute = {
    readonly kind: "external" | "none" | "preview" | "not-found";
    /** kind 为 external 时携带外跳 URL。 */
    readonly url?: string;
    /** kind 为 preview / not-found 时携带候选根探测产物 / 归一化目标路径。 */
    readonly path?: string;
};

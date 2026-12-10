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

/** 链接点击的路由意图：外跳 / 无动作 / 应用内打开 / 路径未命中。 */
export type ChatLinkRoute = {
    readonly kind: "external" | "none" | "preview" | "not-found";
    /** kind 为 external 时携带外跳 URL。 */
    readonly url?: string;
    /** kind 为 preview / not-found 时携带候选根探测产物 / 归一化目标路径。 */
    readonly path?: string;
};

/**
 * ChatMessage 的类型形态（api/model 出口的数据契约面）。
 *
 * 本体是带派生行为的消息运行时具体类，留 internal/domain/component/chat/message/chat-message-entity
 * （api/model 不放带逻辑的实现）；序列化边界走 `ChatMessageDto` 纯数据形状
 * （api/model/chat/message 的 ChatMessageData）。
 */
export type ChatMessage = import("@/internal/domain/component/chat/message/chat-message-entity.js").ChatMessage;

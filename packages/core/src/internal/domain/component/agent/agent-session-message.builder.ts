/**
 * Agent session 消息组装共享规则。
 *
 * InMemoryAgentSession.append / begin 与 EphemeralOverlayAgentSession.append / begin
 * 的逐字段同构组装收敛为一份：由内存会话补齐 id / sessionId / seq / createdAtMs /
 * hidden，provider / modelName 缺省 null（真实落库由 MessageManager 从会话解析），
 * usage / attachments / extra 原样跟随传入实体，附件空数组按未给处理。
 *
 * @module domain/component/agent/agent-session-message.builder
 */

import { NovelMasterChatMessage, type StoredNovelMasterChatMessage } from "@/api/model/message/message.js";

/** {@link AgentSessionMessageBuilder.build} 的入参。 */
interface AgentSessionMessageBuildArgs {
    /** 消息归属的 session id。 */
    sessionId: string;
    /** 消息 id（由调用方产生：in-memory 用 Random.uuid()，ephemeral 用 `ephemeral-${seq}`）。 */
    id: string;
    /** 消息序号（由调用方产生：in-memory 自增，ephemeral 1e9 起 nextSeq）。 */
    seq: number;
    /** 调用方构造的消息实体（只带它知道的字段）。 */
    message: NovelMasterChatMessage;
}

/** Agent session 消息组装规则（两个内存型 session 的同构组装唯一实现）。 */
export const AgentSessionMessageBuilder = {
    build(args: AgentSessionMessageBuildArgs): StoredNovelMasterChatMessage {
        return NovelMasterChatMessage.builder()
            .id(args.id)
            .sessionId(args.sessionId)
            .seq(args.seq)
            .role(args.message.role)
            .content(args.message.content)
            .provider(null)
            .modelName(null)
            .createdAtMs(Date.now())
            .hidden(false)
            .attachments(args.message.attachments != null && args.message.attachments.length > 0 ? args.message.attachments : undefined)
            .usage(args.message.usage)
            .extra(args.message.extra)
            .build() as StoredNovelMasterChatMessage;
    },
} as const;

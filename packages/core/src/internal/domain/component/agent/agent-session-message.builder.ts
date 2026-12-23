/**
 * Agent session 消息组装共享规则。
 *
 * InMemoryAgentSession.append 与 EphemeralOverlayAgentSession.append 的逐字段
 * 同构组装收敛为一份：provider/modelName/raw 缺省 null、createdAtMs 取当下、
 * hidden 恒 false、usage / attachments 条件展开完全一致。id 与 seq 由调用方
 * 各自产生（in-memory 用 Random.uuid() + 自增 seq；ephemeral-overlay 用
 * `ephemeral-${seq}` + 1e9 起 nextSeq），本函数只负责组装。
 *
 * @module domain/component/agent/agent-session-message.builder
 */

import type { ChatMessageData, MessageContent } from "@/api/model/message/message.js";
import type { MessageUsage } from "@/internal/domain/model/message/message-usage.js";
import type { MessageAttachment } from "@/api/model/message/message-attachment.schema.js";

/** {@link AgentSessionMessageBuilder.build} 的消息选项（两成员 append 的 options 同形）。 */
interface AgentSessionMessageOptions {
    provider?: string | null;
    modelName?: string | null;
    providerId?: string | null;
    raw?: Record<string, unknown> | null;
    usage?: MessageUsage;
    attachments?: readonly MessageAttachment[];
}

/** {@link AgentSessionMessageBuilder.build} 的入参。 */
interface AgentSessionMessageBuildArgs {
    /** 消息归属的 session id。 */
    sessionId: string;
    /** 消息 id（由调用方产生：in-memory 用 Random.uuid()，ephemeral 用 `ephemeral-${seq}`）。 */
    id: string;
    /** 消息序号（由调用方产生：in-memory 自增，ephemeral 1e9 起 nextSeq）。 */
    seq: number;
    role: string;
    content: MessageContent;
    options?: AgentSessionMessageOptions;
}

/** Agent session 消息组装规则（两个内存型 session append 的同构组装唯一实现）。 */
export const AgentSessionMessageBuilder = {
    build(args: AgentSessionMessageBuildArgs): ChatMessageData {
        return {
            id: args.id,
            sessionId: args.sessionId,
            seq: args.seq,
            role: args.role,
            content: args.content,
            provider: args.options?.provider ?? null,
            modelName: args.options?.modelName ?? null,
            ...(args.options?.providerId != null ? { providerId: args.options.providerId } : {}),
            raw: args.options?.raw ?? null,
            createdAtMs: Date.now(),
            hidden: false,
            ...(args.options?.usage != null ? { usage: args.options.usage } : {}),
            ...(args.options?.attachments != null && args.options.attachments.length > 0
                ? { attachments: args.options.attachments }
                : {}),
        };
    },
} as const;

/**
 * Chat-backed agent session (SQLite via MessageRuntimeService).
 *
 * @module domain/manager/agent/chat-agent-session
 */

import type { LongTaskHooks } from "@/api/common/cancel/abort-scope.js";
import type { MessageContent } from "@/api/model/message/message.js";
import type { ChatMessageData } from "@/api/model/message/message.js";
import type { MessageExtra } from "@/api/model/message/message-extra.js";
import type { MessageUsage } from "@/internal/domain/model/message/message-usage.js";
import type { MessageAttachment } from "@/api/model/message/message-attachment.schema.js";
import { assert } from "@/api/common/util/assert.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import type { Outcome } from "@/api/common/errors/outcome.js";
import type { MessageChanges, MessageQuery } from "@/internal/domain/repository/message/port/message.port.js";
import type { MessageCompleteChanges } from "@/internal/domain/manager/message/message.manager.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import type { EphemeralOverlayAgentSession } from "./ephemeral-overlay-agent-session.manager.js";
import type { InMemoryAgentSession } from "@/internal/domain/component/agent/agent-in-memory-session.js";

/** 本类消费的消息服务窄切片（签名照抄 MessageRuntimeService；manager 层不引 service）。 */
export interface ChatAgentSessionMessages {
    queryByParams(params: MessageQuery, hooks?: LongTaskHooks): Promise<Outcome<ChatMessageData[]>>;
    append(
        sessionId: string,
        role: string,
        content: MessageContent,
        options?: {
            provider?: string | null;
            /** 厂商模型 id（写入 `model_name` 列，统计页接续/筛选用）。 */
            modelName?: string | null;
            /** 服务商配置 id：只随用量记进账本，不写消息表。 */
            providerId?: string | null;
            /** 结构化附件；写入 `attachments_json`，不写入 `content_json`。 */
            attachments?: readonly MessageAttachment[];
            /** LLM token usage（assistant message 持久化）。 */
            usage?: MessageUsage;
            /** 厂商响应里跟着消息走的非内容字段（assistant message 持久化）。 */
            extra?: MessageExtra;
        }
    ): Promise<Result<ChatMessageData, AppError>>;
    begin(
        sessionId: string,
        role: string,
        content: MessageContent,
        options?: {
            provider?: string | null;
            /** 厂商模型 id（写入 `model_name` 列，统计页接续/筛选用）。 */
            modelName?: string | null;
            /** 服务商配置 id：只随用量记进账本，不写消息表。 */
            providerId?: string | null;
            /** 结构化附件；写入 `attachments_json`，不写入 `content_json`。 */
            attachments?: readonly MessageAttachment[];
            /** LLM token usage（assistant message 持久化）。 */
            usage?: MessageUsage;
            /** 厂商响应里跟着消息走的非内容字段（assistant message 持久化）。 */
            extra?: MessageExtra;
        }
    ): Promise<Result<ChatMessageData, AppError>>;
    complete(messageId: string, changes: MessageCompleteChanges): Promise<Result<boolean, AppError>>;
    updateByParams(id: string, changes: MessageChanges): Promise<Result<boolean, AppError>>;
    updateHiddenRange(sessionId: string, fromSeq: number, toSeq: number, hidden: boolean): Promise<Result<number, AppError>>;
    truncateAfter(sessionId: string, afterMessageId: string | null): Promise<Result<void, AppError>>;
}

/** {@link ChatAgentSession.append} 的消息选项（透传 `MessageRuntimeService.append`）。 */
interface ChatAgentSessionAppendOptions {
    provider?: string | null;
    modelName?: string | null;
    providerId?: string | null;
    usage?: MessageUsage;
    /** 结构化附件：透传给 `MessageRuntimeService.append`（写 `attachments_json`）。 */
    attachments?: readonly MessageAttachment[];
    /** 厂商响应里跟着消息走的非内容字段：透传 `MessageRuntimeService.append`（写 `extra_json`）。 */
    extra?: MessageExtra;
}

/**
 * Agent session adapter over {@link ChatAgentSessionMessages}.
 *
 * 依赖构造参数改取值属性（对象装配拍板②）：messages 切片在用的时候才取
 * messages 行（MessageRuntimeService 结构满足本切片）；sessionId 等是每会话
 * 数据参数，保留构造参数。
 *
 * workplaceScopeSessionId 决定规则评估与 workplace 服务的 scope：主 session 等于
 * 自身；子 session 指向父 session（子 agent 在父 session 工作区工作）。
 * kkvScopeSessionId 决定 file_cache 的 KKV 归属：永远等于自身
 * sessionId（子会话仅做文件缓存隔离）。runChildAgent 装配子 agent 时显式传入
 * parentSessionId 作为第二位位置参数，第三位走默认值（= childSessionId）。
 */
export class ChatAgentSession {
    /** 本类消费的消息服务窄切片（messages 行，当代实例一代一套）。 */
    private get messages(): ChatAgentSessionMessages { return CoreContainer.get("messageRuntimeService"); }

    constructor(readonly sessionId: string, readonly workplaceScopeSessionId: string = sessionId, readonly kkvScopeSessionId: string = sessionId) {}

    async list(): Promise<readonly ChatMessageData[]> {
        // 可见-only 走 SQL 层过滤（`AND hidden = 0`，不解压隐藏行正文），返回集合
        // 与「全量 + JS filter(!hidden)」逐条等价（含顺序）。本方法被 agent-runner
        // 每 step 调一次，而压缩/置位后的会话里 hidden 行常占多数——全量拉回再逐条
        // 解压是大会话上的秒级卡顿源（与 UI 读口同款修法）。
        // 读口改 Outcome 后此处转回数组：已知失败抛出交 runner 收口；未注入 hooks，
        // 中断分支不可达，命中即不变量破坏（断言而非取消语义）。
        const read = await this.messages.queryByParams({ sessionId: this.sessionId, hidden: false });
        // nm-throw: keep — Outcome→throw 转码：已知失败抛出交 runner catch 统一收口（见上注释）。
        if (read.kind === "failed") { throw read.error; }
        assert(read.kind === "completed", "ChatAgentSession.list 未注入 hooks，queryByParams 不应产生中断");
        return read.value;
    }

    async append(role: string, content: MessageContent, options?: ChatAgentSessionAppendOptions): Promise<Result<ChatMessageData, AppError>> {
        // 已知失败沿返回值接力（五期门⑦）：消息仓储 `Result` 原样透传，由 agent
        // turn loop 框架级统一收口。
        return this.messages.append(this.sessionId, role, content, options);
    }

    async begin(role: string, content: MessageContent, options?: ChatAgentSessionAppendOptions): Promise<Result<ChatMessageData, AppError>> {
        return this.messages.begin(this.sessionId, role, content, options);
    }

    async complete(messageId: string, changes: MessageCompleteChanges): Promise<Result<boolean, AppError>> {
        return this.messages.complete(messageId, changes);
    }

    async updateByParams(messageId: string, changes: MessageChanges): Promise<Result<boolean, AppError>> {
        return this.messages.updateByParams(messageId, changes);
    }

    async hideRange(fromSeq: number, toSeq: number): Promise<Result<number, AppError>> {
        return this.messages.updateHiddenRange(this.sessionId, fromSeq, toSeq, true);
    }

    /** nm-style: keep-public — 检查器跨类同名误判：AgentSession 端口契约方法，三个实现共享此名。 */
    async truncateAfterMessage(afterMessageId: string | null): Promise<Result<void, AppError>> {
        return this.messages.truncateAfter(this.sessionId, afterMessageId);
    }
}

/**
 * Agent session 统一类型：三个实现的结构化 union（原
 * domain/model/agent/agent-session.ts 端口删除后的类型别名，非端口接口）。
 *
 * 上层消费方（DefaultAgentRunner 的 session 构造参数、压缩链
 * shouldRequestCompaction）经本别名引用；component/model
 * 等低层消费方用文件内本地结构化窄切片，不上引本文件。union 住本文件是因
 * manager/** 命名守卫只收 *.manager.ts，而它引用 manager 类、不能下沉 model 层。
 */
export type AgentSession = ChatAgentSession | EphemeralOverlayAgentSession | InMemoryAgentSession;

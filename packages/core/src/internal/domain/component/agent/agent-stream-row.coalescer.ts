import type { LlmProtocolKind } from "@/api/model/llm/index.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import { TextBlock, ThinkingBlock } from "@/api/model/message/content-block.js";
import type { ContentBlock, MessageContent } from "@/api/model/message/content-block.js";
import { NovelMasterChatMessage } from "@/api/model/message/message.js";
import { LogFactory } from "@/api/common/log/log-factory.js";

const log = LogFactory.create("agent.stream-row");

/** 两次写库之间的最小间隔（毫秒）。 */
const FLUSH_INTERVAL_MS = 500;

/**
 * 一步生成的流式落库：首个内容增量到达时插一条 assistant 行，之后的增量节流写进同一行；
 * 同一时刻只有一个写在途，在途期间来的增量只累积。写失败只记日志，不打断生成。
 *
 * @module domain/component/agent/agent-stream-row.coalescer
 */
/** 这一步的会话落库口：插 assistant 行、改它的正文。 */
export interface AgentStreamRowMessages {
    append(sessionId: string, message: NovelMasterChatMessage): Promise<Result<NovelMasterChatMessage, AppError>>;
    updateByParams(sessionId: string, id: string, changes: { content: MessageContent }): Promise<Result<boolean, AppError>>;
}

export class AgentStreamRowCoalescer {
    private thinking = "";
    private text = "";
    private rowId: string | null = null;
    private row: NovelMasterChatMessage | null = null;
    private beginPromise: Promise<void> | null = null;
    private beginFailed = false;
    private flushTimer: ReturnType<typeof setTimeout> | null = null;
    private flushInFlight: Promise<void> | null = null;
    private dirty = false;
    private closing = false;
    private lastFlushAtMs = 0;

    constructor(private readonly messages: AgentStreamRowMessages, private readonly logContext: { sessionId: string; projectId: string }, private readonly onRowBegun: () => void, private readonly protocol: LlmProtocolKind) {}

    /** 已经插进去的那一行；还没插或插失败时是 null。 */
    get id(): string | null {
        return this.rowId;
    }

    /** 建行时落库的那条消息（带会话 id / seq / 创建时间）；还没建出来时为 null。 */
    get message(): NovelMasterChatMessage | null {
        return this.row;
    }

    /** 收到一个内容增量：累积起来，必要时插行，并安排一次节流写。 */
    push(kind: "text" | "thinking", delta: string): void {
        if (kind === "text") {
            this.text += delta;
        } else {
            this.thinking += delta;
        }
        this.dirty = true;
        this.begin();
        this.scheduleFlush();
    }

    /** 一步结束：停掉定时器、等插行和在途写落地；flushLatest 为 true 时把最新内容也写进去。 */
    async settle(flushLatest: boolean): Promise<void> {
        this.closing = true;
        if (this.flushTimer != null) {
            clearTimeout(this.flushTimer);
            this.flushTimer = null;
        }
        await this.beginPromise;
        await this.flushInFlight;
        if (flushLatest && this.rowId != null) {
            await this.writeLatest();
        }
    }

    private content(): MessageContent {
        const blocks: ContentBlock[] = [];
        if (this.thinking !== "") {
            blocks.push(new ThinkingBlock(this.thinking, { protocol: this.protocol }));
        }
        if (this.text !== "") {
            blocks.push(new TextBlock(this.text, { protocol: this.protocol }));
        }
        return blocks;
    }

    private begin(): void {
        if (this.rowId != null || this.beginPromise != null || this.beginFailed) {
            return;
        }
        this.lastFlushAtMs = Date.now();
        const pending = this.beginRow();
        this.beginPromise = pending;
        void pending.then(() => {
            if (this.beginPromise === pending) {
                this.beginPromise = null;
            }
        });
    }

    private async beginRow(): Promise<void> {
        try {
            const begun = await this.messages.append(this.logContext.sessionId, NovelMasterChatMessage.builder().role("assistant").content(this.content()).build());
            if (!begun.ok) {
                this.beginFailed = true;
                log.error("stream_row_begin_failed", { stage: "stream_row_begin", ...this.logContext, error: begun.error });
                return;
            }
            this.rowId = begun.value.id;
            this.row = begun.value;
            this.onRowBegun();
        } catch (error) {
            this.beginFailed = true;
            log.error("stream_row_begin_failed", { stage: "stream_row_begin", ...this.logContext, error });
        }
    }

    private scheduleFlush(): void {
        if (this.closing || this.flushTimer != null || this.flushInFlight != null) {
            return;
        }
        const delay = Math.max(0, FLUSH_INTERVAL_MS - (Date.now() - this.lastFlushAtMs));
        this.flushTimer = setTimeout(() => {
            this.flushTimer = null;
            if (this.closing || this.flushInFlight != null) {
                return;
            }
            const pending = (this.beginPromise ?? Promise.resolve()).then(() => this.writeLatest());
            this.flushInFlight = pending;
            void pending.finally(() => {
                this.flushInFlight = null;
                if (this.dirty && !this.closing) {
                    this.scheduleFlush();
                }
            });
        }, delay);
    }

    private async writeLatest(): Promise<void> {
        this.dirty = false;
        this.lastFlushAtMs = Date.now();
        const content = this.content();
        if (this.rowId == null || content.length === 0) {
            return;
        }
        try {
            const updated = await this.messages.updateByParams(this.logContext.sessionId, this.rowId, { content });
            if (!updated.ok) {
                log.error("stream_row_update_failed", { stage: "stream_row_update", ...this.logContext, messageId: this.rowId, error: updated.error });
            }
        } catch (error) {
            log.error("stream_row_update_failed", { stage: "stream_row_update", ...this.logContext, messageId: this.rowId, error });
        }
    }
}

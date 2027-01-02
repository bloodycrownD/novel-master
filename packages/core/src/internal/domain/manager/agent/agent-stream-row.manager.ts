/**
 * 流式行：一步生成期间，首个内容增量到达时插一条 assistant 行，之后按内容块节流写进同一行——
 * 写进去的就是这一步到目前为止的块，和最终内容同构。同一时刻只有一个写在途，在途期间来的增量只累积。
 * 写失败只记日志，不打断生成。
 * 它也是一步流式回复的惟一出口：攒下的增量事件按同一节拍发上总线，手机端收到即用、不再自己攒。
 * 每步的状态由运行循环用 AgentStreamRowState 新建，连同 AgentStreamContext 在方法之间传递；消息行经 messageManager 行读写。消费方是 agent-turn。
 *
 * @module domain/manager/agent/agent-stream-row
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import type { LlmBlockStreamEvent } from "@/api/model/llm/index.js";
import { TextBlock, ThinkingBlock } from "@/api/model/message/content-block.js";
import type { MessageContent } from "@/api/model/message/content-block.js";
import { NovelMasterChatMessage } from "@/api/model/message/message.js";
import type { MessageStreamChanges } from "@/api/model/message/message-changes.js";
import { EVENT_AGENT_STREAM_TEXT_DELTA, EVENT_AGENT_STREAM_THINKING_DELTA } from "@/api/model/events/event-types.js";
import type { AgentStreamRowState } from "@/internal/domain/model/agent/agent-stream-row-state.js";
import type { AgentStreamContext } from "@/internal/domain/model/agent/agent-stream-context.js";
import { BlockProtocolMapper } from "@/internal/domain/component/llm/block-protocol.mapper.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import { LogFactory } from "@/api/common/log/log-factory.js";

const log = LogFactory.create("agent.stream-row");

/** 两个节拍之间的间隔（毫秒）：发事件与写库同拍，硬杀时最多丢一个间隔的内容。 */
const FLUSH_INTERVAL_MS = 32;

export class AgentStreamRowManager {
    private get messageManager() { return CoreContainer.get("messageManager"); }
    private get eventBus() { return CoreContainer.get("eventBus"); }

    /** 收到一件块事件：增量更新块快照、攒着待发、必要时插行并安排一个节拍；定型把快照换成定型块。换了块先把前一块的增量发出去，不同块不交错。 */
    push(context: AgentStreamContext, state: AgentStreamRowState, event: LlmBlockStreamEvent): void {
        if (event.type === "CHAT:BLOCK_END") {
            state.blocks.set(event.index, event.block);
            return;
        }
        const last = state.pending.at(-1);
        if (last != null && last.index !== event.index) {
            this.flushPending(context, state);
        }
        state.blocks.set(event.index, event.type === "CHAT:TEXT_DELTA" ? new TextBlock(event.snapshot) : new ThinkingBlock(event.snapshot));
        state.pending.push(event);
        state.dirty = true;
        if (state.rowId == null && state.beginPromise == null && !state.beginFailed) {
            state.lastFlushAtMs = Date.now();
            const pending = (async () => {
                try {
                    const message = NovelMasterChatMessage.builder().role("assistant").content(this.queryBlocks(context, state)).build();
                    const begun = await this.messageManager.append(context.sessionId, message);
                    if (!begun.ok) {
                        state.beginFailed = true;
                        log.error("stream_row_begin_failed", { stage: "stream_row_begin", sessionId: context.sessionId, projectId: context.projectId, error: begun.error });
                        return;
                    }
                    state.rowId = begun.value.id;
                    state.rowSeq = begun.value.seq;
                    state.rowModelName = begun.value.modelName ?? null;
                    state.rowCreatedAtMs = begun.value.createdAtMs;
                } catch (error) {
                    state.beginFailed = true;
                    log.error("stream_row_begin_failed", { stage: "stream_row_begin", sessionId: context.sessionId, projectId: context.projectId, error });
                }
            })();
            state.beginPromise = pending;
            void pending.then(() => {
                if (state.beginPromise === pending) {
                    state.beginPromise = null;
                }
            });
        }
        this.scheduleFlush(context, state);
    }

    /** 把攒下的增量发上总线：同一个块的增量合成一条事件。排在后面的定型事件（工具调用）和收尾之前必须先调它。 */
    flushPending(context: AgentStreamContext, state: AgentStreamRowState): void {
        const events = state.pending.splice(0);
        if (events.length > 0) {
            this.eventBus.publish(events[0]!.type === "CHAT:TEXT_DELTA" ? EVENT_AGENT_STREAM_TEXT_DELTA : EVENT_AGENT_STREAM_THINKING_DELTA, { sessionId: context.sessionId, runId: context.runId, blockIndex: events[0]!.index, text: events.map((event) => event.text).join("") });
        }
    }

    /** 一步结束：停掉节拍、把攒下的增量发出去、等插行和在途写落地；flushLatest 为 true 时把最新内容也写进去。收尾过就不再动作。 */
    async settle(context: AgentStreamContext, state: AgentStreamRowState, flushLatest: boolean): Promise<void> {
        if (!state.closing) {
            state.closing = true;
            if (state.flushTimer != null) {
                clearTimeout(state.flushTimer);
                state.flushTimer = null;
            }
            this.flushPending(context, state);
            await state.beginPromise;
            await state.flushInFlight;
            this.flushPending(context, state);
            if (flushLatest && state.rowId != null) {
                await this.writeLatest(context, state);
            }
        }
    }

    /** 把流式行写成最终内容：先收住节拍并把增量发完，再改这一行。没建过行、或行已不在时返回 null，由调用方整条落库。 */
    async complete(context: AgentStreamContext, state: AgentStreamRowState, changes: MessageStreamChanges): Promise<Result<NovelMasterChatMessage | null, AppError>> {
        await this.settle(context, state, false);
        const rowId = state.rowId;
        if (rowId != null) {
            const updated = await this.messageManager.updateByParams(context.sessionId, rowId, changes);
            if (!updated.ok) {
                return Result.err(updated.error);
            }
            if (updated.value) {
                // 更新成功后当场拼出落库的那条消息交回：身份取自插行时的四个事实。
                // 流式行建行时没有用量：本轮用量随最终写入落到这条消息上，账本记的是这一份。
                return Result.ok(NovelMasterChatMessage.builder().id(rowId).sessionId(context.sessionId).seq(state.rowSeq).role("assistant").modelName(state.rowModelName).createdAtMs(state.rowCreatedAtMs).usage(changes.usage).build());
            }
        }
        return Result.ok(null);
    }

    private scheduleFlush(context: AgentStreamContext, state: AgentStreamRowState): void {
        if (state.closing || state.flushTimer != null || state.flushInFlight != null) {
            return;
        }
        const delay = Math.max(0, FLUSH_INTERVAL_MS - (Date.now() - state.lastFlushAtMs));
        state.flushTimer = setTimeout(() => {
            state.flushTimer = null;
            if (state.closing || state.flushInFlight != null) {
                return;
            }
            this.flushPending(context, state);
            const pending = (state.beginPromise ?? Promise.resolve()).then(() => this.writeLatest(context, state));
            state.flushInFlight = pending;
            void pending.finally(() => {
                state.flushInFlight = null;
                if (state.dirty && !state.closing) {
                    this.scheduleFlush(context, state);
                }
            });
        }, delay);
    }

    private async writeLatest(context: AgentStreamContext, state: AgentStreamRowState): Promise<void> {
        state.dirty = false;
        state.lastFlushAtMs = Date.now();
        const content = this.queryBlocks(context, state);
        const rowId = state.rowId;
        if (rowId == null || content.length === 0) {
            return;
        }
        try {
            const updated = await this.messageManager.updateByParams(context.sessionId, rowId, { content });
            if (!updated.ok) {
                log.error("stream_row_update_failed", { stage: "stream_row_update", sessionId: context.sessionId, projectId: context.projectId, messageId: rowId, error: updated.error });
            }
        } catch (error) {
            log.error("stream_row_update_failed", { stage: "stream_row_update", sessionId: context.sessionId, projectId: context.projectId, messageId: rowId, error });
        }
    }

    /** 这一步到现在为止的内容块：按块位置排好的非空块，打上协议标记——写库用它，请求被按停时运行循环也拿它拼这一步的结果。正文 / 思考块的空判据与协议层收尾一致（只有签名的思考块算有内容）。 */
    queryBlocks(context: AgentStreamContext, state: AgentStreamRowState): MessageContent {
        const blocks = [...state.blocks].sort((a, b) => a[0] - b[0]).map(([, block]) => block).filter((block) => {
            if (block.type === "text") return block.text !== "";
            if (block.type === "thinking") return block.text !== "" || block.signature != null;
            return true;
        });
        return BlockProtocolMapper.tag(blocks, context.protocol);
    }
}

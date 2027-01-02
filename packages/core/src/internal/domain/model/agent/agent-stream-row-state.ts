/**
 * 一步流式行的状态：每步由运行循环新建一份，在 AgentStreamRowManager 的方法之间传递（连同 AgentStreamContext）。
 * 没有输出、没有消息对象：除了插行得到的四个事实，其余都是运行中会变的；它持有的内容块就是这一步到目前为止的模型输出，键是块在最终内容里的位置。
 *
 * @module domain/model/agent/agent-stream-row-state
 */

import type { TextDeltaStreamEvent, ThinkingDeltaStreamEvent } from "@/api/model/llm/index.js";
import type { ContentBlock } from "@/api/model/message/content-block.js";

export class AgentStreamRowState {
    /** 到目前为止的内容块（缺的位置空着）：增量期间是正文 / 思考的快照块，定型后换成定型块。 */
    readonly blocks = new Map<number, ContentBlock>();
    /** 攒下还没发上总线的增量事件，协议层来什么攒什么；每个节拍发一次，同一时刻只有同一个块的。 */
    pending: Array<TextDeltaStreamEvent | ThinkingDeltaStreamEvent> = [];
    /** 插行得到的事实：行的 id，以及库里给这条消息定的 seq / 模型名 / 创建时间。还没插或插失败时 rowId 为 null，其余三个无意义。 */
    rowId: string | null = null;
    rowSeq = 0;
    rowModelName: string | null = null;
    rowCreatedAtMs = 0;
    beginPromise: Promise<void> | null = null;
    beginFailed = false;
    flushTimer: ReturnType<typeof setTimeout> | null = null;
    flushInFlight: Promise<void> | null = null;
    dirty = false;
    /** 收尾后为 true：之后的增量不再安排写入，settle 不再动作。 */
    closing = false;
    lastFlushAtMs = 0;
}

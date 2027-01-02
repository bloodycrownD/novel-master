/**
 * 测试助手：流式请求的增量收集与按块位归位。
 *
 * `collectStreamEvents` 只把增量取干净，不顺带 await `result`——中途按停的用例要并发取增量，
 * 结果由用例自己从 `request.result` 等。`blocksFromStreamEvents` 的空判据对齐生产侧
 * `AgentStreamRowManager.queryBlocks`：正文看文本非空，思考块文本非空或带签名，其它类型都留。
 *
 * @module test/helpers/stream-request
 */

import type { LlmStreamEvent, LlmStreamRequest } from "../../src/api/model/llm/index.js";
import type { ContentBlock } from "../../src/api/model/message/content-block.js";

/** 把流式请求的增量取干净，直到 `done`；不 await `result`。 */
export async function collectStreamEvents(request: LlmStreamRequest): Promise<LlmStreamEvent[]> {
    const events: LlmStreamEvent[] = [];
    for (let next = await request.next(); !next.done; next = await request.next()) {
        events.push(next.value);
    }
    return events;
}

/** 从定型块增量里按 `index` 归位（同索引后到的覆盖先到的），按索引升序取出非空内容块。 */
export function blocksFromStreamEvents(events: readonly LlmStreamEvent[]): ContentBlock[] {
    const byIndex = new Map<number, ContentBlock>();
    for (const event of events) {
        if (event.type === "CHAT:BLOCK_END") {
            byIndex.set(event.index, event.block);
        }
    }
    return [...byIndex.entries()]
        .sort((a, b) => a[0] - b[0])
        .map(([, block]) => block)
        .filter((block) => {
            if (block.type === "text") return block.text !== "";
            if (block.type === "thinking") return block.text !== "" || block.signature != null;
            return true;
        });
}

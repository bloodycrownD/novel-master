/**
 * FIFO 流式 wire 队列：保序写入 thinking / 正文分区，相邻同 kind 可合并。
 */
import type {StreamWireChunk, StreamWireKind} from '@/lib/model/chat/stream-wire-queue';

export type {StreamWireChunk, StreamWireKind} from '@/lib/model/chat/stream-wire-queue';

export const StreamWireQueue = {
    /** 追加 wire 块；与队尾同 kind（且同块索引，若带）时合并 delta，禁止 kind 重排。 */
    append: (queue: StreamWireChunk[], chunk: StreamWireChunk): void => {
        if (chunk.delta.length === 0) {
            return;
        }
        const last = queue[queue.length - 1];
        if (last != null && last.kind === chunk.kind && last.blockIndex === chunk.blockIndex) {
            queue[queue.length - 1] = {
                kind: chunk.kind,
                delta: last.delta + chunk.delta,
                ...(chunk.blockIndex != null ? {blockIndex: chunk.blockIndex} : {}),
            };
            return;
        }
        queue.push({
            kind: chunk.kind,
            delta: chunk.delta,
            ...(chunk.blockIndex != null ? {blockIndex: chunk.blockIndex} : {}),
        });
    },

    /** 合并队列中相邻同 kind（且同块索引，若带）段，返回新数组（输入顺序不变）。 */
    coalesce: (queue: readonly StreamWireChunk[]): StreamWireChunk[] => {
        if (queue.length === 0) {
            return [];
        }
        const out: StreamWireChunk[] = [{...queue[0]}];
        for (let i = 1; i < queue.length; i++) {
            const chunk = queue[i]!;
            const prev = out[out.length - 1]!;
            if (prev.kind === chunk.kind && prev.blockIndex === chunk.blockIndex) {
                out[out.length - 1] = {
                    kind: prev.kind,
                    delta: prev.delta + chunk.delta,
                    ...(chunk.blockIndex != null ? {blockIndex: chunk.blockIndex} : {}),
                };
            } else {
                out.push({...chunk});
            }
        }
        return out;
    },

    /** 队列内字符总数（用于溢出判定）。 */
    charCount: (queue: readonly StreamWireChunk[]): number => {
        let total = 0;
        for (const chunk of queue) {
            total += chunk.delta.length;
        }
        return total;
    },
} as const;

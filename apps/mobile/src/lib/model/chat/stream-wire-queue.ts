/**
 * FIFO 流式 wire 队列：保序写入 thinking / 正文分区，相邻同 kind 可合并。
 */

export type StreamWireKind = 'text' | 'thinking';

export type StreamWireChunk = {
    readonly kind: StreamWireKind;
    readonly delta: string;
};

import type {StreamWireChunk} from './stream-wire-queue';

export type StreamApplyBuffer = {
    /** 追加单段（保序 FIFO）。 */
    push: (chunk: StreamWireChunk) => void;
    /** 批量追加（段间顺序不变）。 */
    pushAll: (chunks: readonly StreamWireChunk[]) => void;
    flush: () => void;
    reset: () => void;
    dispose: () => void;
};

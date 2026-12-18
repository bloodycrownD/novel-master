/**
 * 会话 run 状态写通 coalescer（`session_run_state` 表的节流写入口）。
 *
 * 随 service-rules R14「核心收受理/状态机/写通/水合」从手机端
 * lib/logic/chat/run-state-writethrough 逐字平移（行为零改动；日志通道换
 * core LogFactory）。三态形态参照 sse-chunk-emitter（append / flush / dispose）：
 * - `append(state)`：全量快照式暂存（多次 append 只保留最新一份，天然合并），
 *   并按需调度定时写——正常档 250ms；单次载荷超过阈值（约 1MB，按字符数
 *   近似）时降频到 1s，防大 partial 高频全量覆盖造成的写放大；
 * - `flush()`：取消定时器并立即发起写（同步发起、异步完成；写失败吞错留
 *   日志，不外抛）。step 边界 / 单元替换 / manager dispose 前的「尽力
 *   落盘」都走这里；
 * - `dispose()`：取消定时器并丢弃未写数据，此后 append/flush 均为 no-op
 *   （僵尸写防御——被替换的旧 run 不得再覆盖新 run 的行）。
 *
 * 写的发起顺序即同步调用顺序：flush 内部同步调用 write，调用方「先 flush
 * 旧 coalescer、后建新单元」即可保证旧写先于新写发起（底层 SQLite 单写者
 * 按发起序串行执行）。
 *
 * @module domain/component/session-run-state/run-state-writethrough.coalescer
 */
import type { SessionRunState } from "@/api/model/session-run-state/session-run-state.js";
import { LogFactory } from "@/api/common/log/log-factory.js";

/** 写通 coalescer 契约（类型随 R14 收核心；端上旧别名同步退役）。 */
export type RunStateWritethroughCoalescer = {
    append(state: SessionRunState): void;
    flush(): void;
    dispose(): void;
    isDisposed(): boolean;
    hasPending(): boolean;
};

/** 正常合并窗口（毫秒）：窗口内多次 append 只产生一次写。 */
export const RUN_STATE_WRITETHROUGH_INTERVAL_MS = 250;

/** 大载荷降频档（毫秒）：单次载荷超阈值时改用本间隔。 */
export const RUN_STATE_WRITETHROUGH_SLOW_INTERVAL_MS = 1_000;

/**
 * 大载荷阈值（字符数近似 1MB）：partial 全量覆盖写下，行体积主要由
 * partial_text/partial_thinking 贡献，按字符量估算足以触发降频。
 */
const RUN_STATE_WRITETHROUGH_LARGE_PAYLOAD_CHARS = 1_000_000;

/** 实际落库函数（manager 注入 runState 持久层的 upsert 窄口）。 */
type RunStateWritethroughWriteFn = (state: SessionRunState) => Promise<void>;

/** 估算单次载荷大小（字符数）：partial 两段 + pending 链接 JSON。 */
export type RunStateWritethroughOptions = {
    /** 正常档间隔（测试可覆盖）。 */
    readonly intervalMs?: number;
    /** 慢档间隔（测试可覆盖）。 */
    readonly slowIntervalMs?: number;
    /** 大载荷阈值字符数（测试可覆盖）。 */
    readonly largePayloadChars?: number;
};

/** 写通 coalescer 的共享状态槽：timer/scheduledMs 是被重绑的调度游标，pending 是待写快照，disposed 是僵尸写防御闸。 */
type RunStateWritethroughSlot = {
    pending: SessionRunState | null;
    timer: ReturnType<typeof setTimeout> | null;
    /** 当前定时器的档位（毫秒）：仅当新载荷要求更慢的档时才重排。 */
    scheduledMs: number;
    disposed: boolean;
};

/** 落库失败告警通道（core 日志入口，scope 按功能）。 */
const writethroughLog = LogFactory.create("chat.run-state-writethrough");

function clearTimer(slot: RunStateWritethroughSlot): void {
    if (slot.timer != null) {
        clearTimeout(slot.timer);
        slot.timer = null;
    }
    slot.scheduledMs = 0;
}

/** 定时到期/flush 的共同落点：取走 pending 并同步发起写（吞错留日志）。 */
function writeNow(slot: RunStateWritethroughSlot, write: RunStateWritethroughWriteFn): void {
    slot.timer = null;
    slot.scheduledMs = 0;
    if (slot.pending == null) {
        return;
    }
    const state = slot.pending;
    slot.pending = null;
    write(state).catch(err => {
        writethroughLog.error("run state write failed", {error: err});
    });
}

export const RunStateWritethroughCoalescer = {
    create: (write: RunStateWritethroughWriteFn, options?: RunStateWritethroughOptions): RunStateWritethroughCoalescer => {
        const intervalMs = options?.intervalMs ?? RUN_STATE_WRITETHROUGH_INTERVAL_MS;
        const slowIntervalMs = options?.slowIntervalMs ?? RUN_STATE_WRITETHROUGH_SLOW_INTERVAL_MS;
        const largePayloadChars = options?.largePayloadChars ?? RUN_STATE_WRITETHROUGH_LARGE_PAYLOAD_CHARS;

        const slot: RunStateWritethroughSlot = {pending: null, timer: null, scheduledMs: 0, disposed: false};

        return {
            append(state: SessionRunState): void {
                if (slot.disposed) {
                    return;
                }
                slot.pending = state;
                const payloadChars = (state.partialText?.length ?? 0) + (state.partialThinking?.length ?? 0) + (state.pendingChildrenJson?.length ?? 0);
                const wantMs = payloadChars > largePayloadChars ? slowIntervalMs : intervalMs;
                if (slot.timer == null) {
                    slot.timer = setTimeout(() => writeNow(slot, write), wantMs);
                    slot.scheduledMs = wantMs;
                } else if (wantMs > slot.scheduledMs) {
                    // 载荷变大 → 升到慢档重排（推迟写，防写放大）；变小则等本轮到期
                    // 后自然恢复快档，不做提前重排。
                    clearTimer(slot);
                    slot.timer = setTimeout(() => writeNow(slot, write), wantMs);
                    slot.scheduledMs = wantMs;
                }
            },

            flush(): void {
                if (slot.disposed) {
                    return;
                }
                clearTimer(slot);
                writeNow(slot, write);
            },

            dispose(): void {
                clearTimer(slot);
                slot.pending = null;
                slot.disposed = true;
            },

            // nm-style: keep-public — 测试接缝探针：disposed 是僵尸写防御闸，mobile session-stream-unit-persist 测试经它锁「dispose 后 append/flush no-op」契约，生产消费走类型契约的 append/flush/dispose。
            isDisposed(): boolean {
                return slot.disposed;
            },

            // nm-style: keep-public — 测试接缝探针：pending 在途快照状态，mobile session-stream-unit-persist 测试经它锁「append 暂存 / flush 取走」的合并窗口契约，生产消费走类型契约的 append/flush/dispose。
            hasPending(): boolean {
                return slot.pending != null;
            },
        };
    },
} as const;

/**
 * 会话 run 状态写通 coalescer（run-state-writethrough 三态）测试。
 *
 * 原手机端 run_state 持久化接线（旧核心会话 run 单元管理器承接的
 * starting/running/settled 行写通、恢复与遗忘）已随重构删除：运行状态
 * 收口核心回合管理器并写会话行 run_state，半截正文改由消息表流式行承担；这里
 * 只保留仍存在的写通合并器纯逻辑用例。
 *
 * @module test/session-stream-unit-persist
 */
import {afterEach, beforeEach, describe, expect, it, jest} from '@jest/globals';
import type {SessionRunState} from '@novel-master/core/model/session-run-state';
import {RUN_STATE_WRITETHROUGH_INTERVAL_MS, RUN_STATE_WRITETHROUGH_SLOW_INTERVAL_MS, RunStateWritethrough} from '@/lib/logic/chat/run-state-writethrough';

/** 时钟起点（fake timers 的 Date.now 从此起算）。 */
const CLOCK_START_MS = 1_000_000;

/** 构造一份 run 状态快照（部分字段可覆盖）。 */
function makeRow(
    sessionId: string,
    overrides: Partial<SessionRunState> = {},
): SessionRunState {
    return {
        status: 'running',
        runId: `run-${sessionId}`,
        startedAtMs: 2_000,
        textChars: 0,
        thinkingChars: 0,
        completionTokens: 0,
        tokenSource: 'heuristic',
        updatedAtMs: 3_000,
        ...overrides,
    };
}

describe('run-state-writethrough（coalescer 三态）', () => {
    beforeEach(() => {
        jest.useFakeTimers();
        jest.setSystemTime(CLOCK_START_MS);
    });

    afterEach(() => {
        jest.useRealTimers();
    });

    it('节流合并：窗口内多次 append 只一次写，落盘为最新快照；窗口滚动后再写', () => {
        const write = jest.fn(async (_state: SessionRunState) => undefined);
        const wt = RunStateWritethrough.create(write);

        wt.append(makeRow('s', {textChars: 1}));
        wt.append(makeRow('s', {textChars: 2}));
        wt.append(makeRow('s', {textChars: 3}));
        // 窗口内不写
        jest.advanceTimersByTime(RUN_STATE_WRITETHROUGH_INTERVAL_MS - 1);
        expect(write).not.toHaveBeenCalled();
        expect(wt.hasPending()).toBe(true);

        // 窗口到期 → 一次写，内容是最后一次 append 的快照
        jest.advanceTimersByTime(1);
        expect(write).toHaveBeenCalledTimes(1);
        expect(write.mock.calls[0][0]).toEqual(
            expect.objectContaining({textChars: 3}),
        );
        expect(wt.hasPending()).toBe(false);

        // 无新数据不再写；新数据重新开窗
        jest.advanceTimersByTime(RUN_STATE_WRITETHROUGH_INTERVAL_MS * 4);
        expect(write).toHaveBeenCalledTimes(1);
        wt.append(makeRow('s', {textChars: 4}));
        jest.advanceTimersByTime(RUN_STATE_WRITETHROUGH_INTERVAL_MS);
        expect(write).toHaveBeenCalledTimes(2);
        expect(write.mock.calls[1][0]).toEqual(
            expect.objectContaining({textChars: 4}),
        );
    });

    it('flush：同步发起写并清 pending（定时器不再触发第二次）；空 pending no-op', () => {
        const write = jest.fn(async (_state: SessionRunState) => undefined);
        const wt = RunStateWritethrough.create(write);

        wt.append(makeRow('s', {textChars: 5}));
        wt.flush();
        // 同步发起——不依赖任何时间推进
        expect(write).toHaveBeenCalledTimes(1);
        expect(write.mock.calls[0][0]).toEqual(
            expect.objectContaining({textChars: 5}),
        );
        expect(wt.hasPending()).toBe(false);

        // 定时器已取消：推进整个窗口不再有第二次写
        jest.advanceTimersByTime(RUN_STATE_WRITETHROUGH_SLOW_INTERVAL_MS * 2);
        expect(write).toHaveBeenCalledTimes(1);

        // 空 pending 的 flush 不产生写
        wt.flush();
        expect(write).toHaveBeenCalledTimes(1);
    });

    it('dispose：丢弃未写数据，此后 append/flush 均为僵尸 no-op（防旧写覆盖新行）', () => {
        const write = jest.fn(async (_state: SessionRunState) => undefined);
        const wt = RunStateWritethrough.create(write);

        wt.append(makeRow('s', {textChars: 7}));
        wt.dispose();
        expect(wt.isDisposed()).toBe(true);
        expect(write).not.toHaveBeenCalled();

        wt.flush(); // dispose 后 flush 不复活
        wt.append(makeRow('s', {textChars: 8}));
        jest.advanceTimersByTime(RUN_STATE_WRITETHROUGH_SLOW_INTERVAL_MS * 2);
        expect(write).not.toHaveBeenCalled();
        expect(wt.hasPending()).toBe(false);
    });

    it('大载荷降频：单次载荷超阈值改用 1s 慢档（防写放大），载荷回落后恢复快档', () => {
        const write = jest.fn(async () => undefined);
        const wt = RunStateWritethrough.create(write, {largePayloadChars: 1_000});

        // 小载荷 → 快档
        wt.append(makeRow('s', {textChars: 1}));
        jest.advanceTimersByTime(RUN_STATE_WRITETHROUGH_INTERVAL_MS - 1);
        // 窗口内来了大载荷 → 升档重排：原快档到期点不写
        wt.append(
            makeRow('s', {runId: '大'.repeat(1_001), textChars: 1_001}),
        );
        jest.advanceTimersByTime(1);
        expect(write).not.toHaveBeenCalled();
        // 慢档 1s 到期才写（重排自大载荷 append 时刻起算）
        jest.advanceTimersByTime(RUN_STATE_WRITETHROUGH_SLOW_INTERVAL_MS - 2);
        expect(write).not.toHaveBeenCalled();
        jest.advanceTimersByTime(1);
        expect(write).toHaveBeenCalledTimes(1);

        // 载荷回落 → 下一轮恢复快档
        wt.append(makeRow('s', {textChars: 2}));
        jest.advanceTimersByTime(RUN_STATE_WRITETHROUGH_INTERVAL_MS);
        expect(write).toHaveBeenCalledTimes(2);
    });

    it('写失败吞错：write 拒绝不外抛、不产生 unhandled rejection', async () => {
        const write = jest.fn(async () => {
            throw new Error('db closed');
        });
        const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
        const wt = RunStateWritethrough.create(write);

        wt.append(makeRow('s', {textChars: 1}));
        wt.flush();
        wt.append(makeRow('s', {textChars: 2}));
        jest.advanceTimersByTime(RUN_STATE_WRITETHROUGH_INTERVAL_MS);
        // 冲掉微任务，确认 catch 路径收敛（无 unhandled rejection 即通过）
        await Promise.resolve();
        expect(write).toHaveBeenCalledTimes(2);
        errorSpy.mockRestore();
    });
});

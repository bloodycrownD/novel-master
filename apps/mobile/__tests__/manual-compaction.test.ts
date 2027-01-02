/**
 * r3-orc-1：runManualCompaction 编排单测。
 *
 * 2026-10-07 起编排不再做 token 预热（与置位同路径，详见被测模块头注释）。
 * R21 编排下沉核心（ManualCompactionManager）后本套件分两层钉：
 * - hooks 映射编排（同层依赖整改后逻辑本体住 manualCompactionManager 行的
 *   run）：核心 `Outcome<{ok}>` 四态 → hooks 映射、尾巴自身抛错的兜底收口——
 *   压缩本体缝 = compactionRepository 行的字面量假件（对象装配改道：register 后经
 *   manualCompaction 行驱动，取件链壳 → manager → 假件）。
 * - 核心编排（断言对象搬核心，T8）：trigger:'manual' 传给压缩本体（compactionOps.run）、取消四态、
 *   深度失败透传、registry 反注册——dist 直构零参 ManualCompactionManager
 *   （db-backup.service.test 先例），conditions / compactionOps / sessionKkv / messages 经
 *   CoreServices 登记假件（registry 用 manager 自有的 AbortRegistry）；壳驱动
 *   时核心 manager 实例登记进 compactionRepository 行。
 */
import {describe, expect, it, jest, beforeEach} from '@jest/globals';

import {ABORT_KEY} from '@novel-master/core/model/abort';
import {CoreServices} from '@novel-master/core/registry';
import {Container} from '@/lib/container';

const mockRunManualCompaction = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockCancelManualCompaction = jest.fn<(...args: unknown[]) => unknown>();

/** 压缩执行仓储假件（对象装配改道：hooks→Outcome 映射住 manualCompactionManager 行，压缩本体缝 = compactionRepository 行；壳经 manualCompaction 行驱动，取件链壳 → manager → 本假件）。 */
function stubDeps(): void {
    Container.register('compactionRepository', {
        runManualCompaction: (...args: unknown[]) => mockRunManualCompaction(...args),
        cancelManualCompaction: (...args: unknown[]) => mockCancelManualCompaction(...args),
    } as never);
}

// dist 直构核心编排体（R21 下沉后的真源；对象装配后构造零参，conditions / sessionKkv / messages 经 CoreServices 登记假件）。
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const {ManualCompactionManager} = require('../../../packages/core/dist/internal/domain/manager/compaction-conditions/manual-compaction.manager.js') as {ManualCompactionManager: new () => {readonly registry: {abort(key: unknown): void; has(key: unknown): boolean}; runManualCompaction(params: unknown): Promise<unknown>}};

const mockGetHideStartDepth = jest.fn<() => Promise<unknown>>();
const mockClearDomain = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockHideRange = jest.fn<(...args: unknown[]) => Promise<unknown>>();
// 压缩本体缝：ManualCompactionManager 把本体委托给 compactionOps 行（CoreContainer.get('compactionOps').run），
// 行槽登记字面量假件，记录编排层传入的 trigger（file_cache 清域是 CompactionOps 自身职责，不在本管理器单测内）。
const mockRunOps = jest.fn<(...args: unknown[]) => Promise<unknown>>();

/** 核心编排的登记假件（与原端上编排同形状；sessionKkv 其余方法兜底空实现）。 */
function stubCoreManager() {
    CoreServices.register('compactionConditionEvaluator' as never, {getHideStartDepth: () => mockGetHideStartDepth()} as never);
    CoreServices.register('messageRuntimeService', {
        listMessageHeadersBySession: jest.fn(async () => ({ok: true, value: []})),
        listBySessionFromSeq: jest.fn(async () => ({kind: 'completed' as const, value: []})),
        hideRange: mockHideRange,
    } as never);
    const sessionKkv: Record<string, jest.Mock> = {
        get: jest.fn(),
        set: jest.fn(),
        delete: jest.fn(),
        clearDomain: mockClearDomain,
    };
    // sessionKkv 是核心包内部行：登记与读取都走引擎条目表（键域不进 CoreServices 对外类型，测试档按字符串键登记）。
    (CoreServices as unknown as {register(name: string, value: unknown): void}).register('sessionKkv', new Proxy(sessionKkv, {get: (target, prop) => target[prop as string] ?? jest.fn()}));
    // compactionOps 行：管理器经 CoreContainer.get('compactionOps') 取压缩本体，run 返回成功哨兵并记录入参。
    CoreServices.register('compactionOps', {run: (...args: unknown[]) => mockRunOps(...args)} as never);
    const manager = new ManualCompactionManager();
    return {manager, registry: manager.registry, sessionKkv};
}

describe('ManualCompactionService（r3-orc-1，R21 端上壳）', () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    it('成功：onSucceeded 先于 onFinally，outcome 如实透传', async () => {
        mockRunManualCompaction.mockResolvedValue({kind: 'completed', value: {ok: true}});
        const order: string[] = [];
        stubDeps();
        await Container.get('manualCompaction').run({projectId: 'p', sessionId: 's-ok'}, {
            onSucceeded: () => {
                order.push('succeeded');
            },
            onFinally: outcome => {
                order.push(`finally:${outcome.ok}`);
            },
        });
        expect(mockRunManualCompaction).toHaveBeenCalledTimes(1);
        expect(order).toEqual(['succeeded', 'finally:true']);
    });

    it('压缩本体返回失败：只走 onFailed + onFinally，error 为 undefined（明确失败哨兵）', async () => {
        mockRunManualCompaction.mockResolvedValue({kind: 'completed', value: {ok: false}});
        const onSucceeded = jest.fn<() => void>();
        const onFailed = jest.fn<(error: unknown) => void>();
        const onFinally = jest.fn<(outcome: {ok: boolean; error: unknown}) => void>();
        stubDeps();
        await Container.get('manualCompaction').run({projectId: 'p', sessionId: 's-fail'}, {
            onSucceeded,
            onFailed,
            onFinally,
        });
        expect(onSucceeded).not.toHaveBeenCalled();
        // 明确失败 → error 为 undefined（调用方据此区分「没重载消息面」的抛错出口）
        expect(onFailed).toHaveBeenCalledWith(undefined);
        expect(onFinally).toHaveBeenCalledWith({ok: false, error: undefined});
    });

    it('压缩链失败（核心 failed 态）：错误原样透传给 onFailed', async () => {
        const boom = new Error('compaction boom');
        mockRunManualCompaction.mockResolvedValue({kind: 'failed', error: boom});
        const onFailed = jest.fn<(error: unknown) => void>();
        const onFinally = jest.fn<(outcome: {ok: boolean; error: unknown}) => void>();
        stubDeps();
        await Container.get('manualCompaction').run({projectId: 'p', sessionId: 's-throw'}, {
            onFailed,
            onFinally,
        });
        expect(onFailed).toHaveBeenCalledWith(boom);
        expect(onFinally).toHaveBeenCalledWith({ok: false, error: boom});
    });

    it('成功尾巴自身抛错：补一次 onFailed；onFinally 不跑（旧码同样不跑 load()）', async () => {
        mockRunManualCompaction.mockResolvedValue({kind: 'completed', value: {ok: true}});
        const boom = new Error('tail boom');
        const onFailed = jest.fn<(error: unknown) => void>();
        const onFinally = jest.fn<(outcome: {ok: boolean; error: unknown}) => void>();
        stubDeps();
        await Container.get('manualCompaction').run({projectId: 'p', sessionId: 's-tail'}, {
            onSucceeded: () => {
                throw boom;
            },
            onFailed,
            onFinally,
        });
        expect(onFailed).toHaveBeenCalledWith(boom);
        // 旧手工副本：成功分支抛错直接进 catch，`await load()` / 补发那一段被跳过。
        expect(onFinally).not.toHaveBeenCalled();
    });

    it('失败尾巴自身抛错：不连弹两条（onFailed 只被调用一次）', async () => {
        mockRunManualCompaction.mockResolvedValue({kind: 'completed', value: {ok: false}});
        const onFailed = jest.fn(() => {
            throw new Error('toast boom');
        });
        const onFinally = jest.fn<(outcome: {ok: boolean; error: unknown}) => void>();
        stubDeps();
        await Container.get('manualCompaction').run({projectId: 'p', sessionId: 's-tailfail'}, {
            onFailed,
            onFinally,
        });
        expect(onFailed).toHaveBeenCalledTimes(1);
    });

    it('成功尾巴抛错且兜底 onFailed 也抛错：兜底的兜底吞掉，仍不外抛', async () => {
        mockRunManualCompaction.mockResolvedValue({kind: 'completed', value: {ok: true}});
        // 「不外抛异常」契约的最后一道出口：调用方是 void 调用，这里逃出去就是
        // unhandled rejection。
        const tailBoom = new Error('tail boom');
        const onFailed = jest.fn(() => {
            throw new Error('toast boom');
        });
        const onFinally = jest.fn<(outcome: {ok: boolean; error: unknown}) => void>();
        stubDeps();
        await Container.get('manualCompaction').run({projectId: 'p', sessionId: 's-tailboom'}, {
            onSucceeded: () => {
                throw tailBoom;
            },
            onFailed,
            onFinally,
        });
        expect(onFailed).toHaveBeenCalledTimes(1);
        expect(onFailed).toHaveBeenCalledWith(tailBoom);
    });
});

describe('runManualCompaction 核心编排（R21 下沉，ManualCompactionManager 直构）', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        mockGetHideStartDepth.mockResolvedValue({ok: true, value: 3});
        mockHideRange.mockResolvedValue({ok: true, value: 0});
        mockClearDomain.mockResolvedValue({ok: true, value: undefined});
        mockRunOps.mockResolvedValue({ok: true, cancelled: false});
    });

    it('T-CR7：编排层是手动入口，压缩本体（compactionOps.run）必须收到 trigger:"manual"', async () => {
        // 编排层（ManualCompactionManager）把压缩本体委托给 compactionOps 行：编排层「是手动入口」
        // 的可见效果 = runManualCompaction 给 ops.run 传 trigger:"manual"。少了 trigger，CompactionOps
        // 走默认 auto 分支**不清** file_cache（手动压缩后新文件不进清单，且编排层无任何报错，属静默
        // 失效），故在此钉死。清 file_cache 是 CompactionOps（核心另一单元）的职责；本单测登记
        // compactionOps 行假件记录 trigger，替代旧「直观测 sessionKkv.clearDomain」断言（管理器不再直触 KKV）。
        const {manager} = stubCoreManager();
        await manager.runManualCompaction({projectId: 'p', sessionId: 's-manual'});
        expect(mockRunOps).toHaveBeenCalledTimes(1);
        expect(mockRunOps).toHaveBeenCalledWith(expect.objectContaining({sessionId: 's-manual', trigger: 'manual'}));
    });

    it('getHideStartDepth 抛错：压缩本体不被调，错误透传 onFailed（核心 catch 转码 AppError、cause 挂原错误）', async () => {
        const boom = new Error('evaluator boom');
        mockGetHideStartDepth.mockRejectedValue(boom);
        const onFailed = jest.fn<(error: unknown) => void>();
        const {manager} = stubCoreManager();
        Container.register('compactionRepository', manager as never);
        await Container.get('manualCompaction').run({projectId: 'p', sessionId: 's-depth'}, {
            onFailed,
        });
        expect(mockHideRange).not.toHaveBeenCalled();
        expect(mockClearDomain).not.toHaveBeenCalled();
        // 断言对象搬核心（T8）：编排内抛错由核心 catch 统一转码
        // AppError("INFRA_UNEXPECTED_ERROR")、原错误挂 cause，壳原样透传。
        expect(onFailed).toHaveBeenCalledTimes(1);
        // AppError 的错误键在 key（code 是数字码位），断言按 key 钉（character-card-document-pick 先例）。
        const forwarded = onFailed.mock.calls[0]?.[0] as {key?: string; cause?: unknown};
        expect(forwarded?.key).toBe('INFRA_UNEXPECTED_ERROR');
        expect(forwarded?.cause).toBe(boom);
    });

    it('T-S16：hide 前取消 → 返回 cancelled Outcome、不跑压缩、只跑 onFinally', async () => {
        const {manager, registry} = stubCoreManager();
        const sessionId = 's-cancel';
        mockGetHideStartDepth.mockImplementation(async () => {
            // 模拟用户在「入口通过后、hide 开始前」点取消（UI 经 registry 派发）。
            registry.abort(ABORT_KEY.compaction(sessionId));
            return {ok: true, value: 3};
        });
        const onSucceeded = jest.fn<() => void>();
        const onFailed = jest.fn<(error: unknown) => void>();
        const onFinally = jest.fn<(outcome: {ok: boolean; error: unknown}) => void>();

        Container.register('compactionRepository', manager as never);
        const outcome = await Container.get('manualCompaction').run({projectId: 'p', sessionId}, {onSucceeded, onFailed, onFinally});

        expect(outcome).toEqual({kind: 'cancelled', reason: 'user-stop'});
        expect(mockHideRange).not.toHaveBeenCalled();
        expect(mockClearDomain).not.toHaveBeenCalled();
        expect(onSucceeded).not.toHaveBeenCalled();
        // 取消不是失败：不弹「压缩失败」尾巴。
        expect(onFailed).not.toHaveBeenCalled();
        expect(onFinally).toHaveBeenCalledWith(expect.objectContaining({ok: false}));
        // finally 反注册：key 不残留（否则后续同会话压缩会被旧 scope 污染）。
        expect(registry.has(ABORT_KEY.compaction(sessionId))).toBe(false);
    });

    it('T-S16：取消后再派发 abort 是 no-op（scope 已 dispose）', async () => {
        const {manager, registry} = stubCoreManager();
        const sessionId = 's-cancel-late';
        mockGetHideStartDepth.mockImplementation(async () => {
            registry.abort(ABORT_KEY.compaction(sessionId));
            return {ok: true, value: 3};
        });
        Container.register('compactionRepository', manager as never);
        const outcome = await Container.get('manualCompaction').run({projectId: 'p', sessionId}, {});
        expect(outcome.kind).toBe('cancelled');
        expect(() => registry.abort(ABORT_KEY.compaction(sessionId))).not.toThrow();
    });

    it('getHideStartDepth 返回已知失败：onFailed 收到 err、不抛（业务失败不走取消通道）', async () => {
        const depthError = new Error('depth read failed');
        mockGetHideStartDepth.mockResolvedValue({ok: false, error: depthError});
        const onFailed = jest.fn<(error: unknown) => void>();
        const onFinally = jest.fn<(outcome: {ok: boolean; error: unknown}) => void>();
        const {manager} = stubCoreManager();
        Container.register('compactionRepository', manager as never);
        await Container.get('manualCompaction').run({projectId: 'p', sessionId: 's-depth-result'}, {onFailed, onFinally});
        expect(onFailed).toHaveBeenCalledWith(depthError);
        expect(onFinally).toHaveBeenCalledWith({ok: false, error: depthError});
        expect(mockHideRange).not.toHaveBeenCalled();
        expect(mockClearDomain).not.toHaveBeenCalled();
    });
});

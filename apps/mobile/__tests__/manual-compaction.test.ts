/**
 * r3-orc-1：runManualCompaction 编排单测。
 *
 * 2026-10-07 起编排不再做 token 预热（与置位同路径，详见被测模块头注释）。
 * R21 编排下沉核心（ManualCompactionManager）后本套件分两层钉：
 * - 端上壳（{@link ManualCompactionService}）：核心 `Outcome<{ok}>` 四态 →
 *   hooks 映射、尾巴自身抛错的兜底收口——驱动 = compactionRepo 字面量 stub
 *   （不经 runtime / holder）。
 * - 核心编排（断言对象搬核心，T8）：trigger:'manual' 清两域、取消四态、
 *   深度失败透传、registry 反注册——dist 直构 ManualCompactionManager
 *   （db-backup.service.test 先例），绑定依赖与原端上编排的字面量假 deps
 *   同形状（registry / conditions / sessionKkv / messages）。
 */
import {describe, expect, it, jest, beforeEach} from '@jest/globals';

import {ABORT_KEY} from '@novel-master/core/model/abort';
import {ManualCompactionService, type ManualCompactionServiceDeps} from '@/lib/service/chat/impl/manual-compaction.service';

const mockRunManualCompaction = jest.fn();
const mockCancelManualCompaction = jest.fn();

function stubDeps(): ManualCompactionServiceDeps {
    return {
        compactionRepo: {
            runManualCompaction: (...args: unknown[]) => mockRunManualCompaction(...args),
            cancelManualCompaction: (...args: unknown[]) => mockCancelManualCompaction(...args),
        },
    };
}

// dist 直构核心编排体（R21 下沉后的真源；db-backup.service.test 的 dist 相对路径先例）。
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const {ManualCompactionManager} = require('../../../packages/core/dist/internal/domain/manager/compaction-conditions/manual-compaction.manager.js') as {ManualCompactionManager: new (deps: Record<string, unknown>) => {runManualCompaction(params: unknown): Promise<unknown>}};
// AbortRegistryFactory 随裁决②撤出公开桶（service-rules §5.4，factory/index.ts abort 段
// 注释），收进核心 internal——与上行同款 dist 直引，测试构造真实登记表。
const {AbortRegistryFactory} = require('../../../packages/core/dist/internal/domain/component/abort/abort-registry.js') as {AbortRegistryFactory: {create: () => unknown}};

const mockGetHideStartDepth = jest.fn();
const mockClearDomain = jest.fn();
const mockHideRange = jest.fn();

/** 核心编排的字面量假 deps（与原端上编排同形状；sessionKkv 其余方法兜底空实现）。 */
function stubCoreManager() {
    const registry = AbortRegistryFactory.create();
    const sessionKkv: Record<string, jest.fn> = {
        get: jest.fn(),
        set: jest.fn(),
        delete: jest.fn(),
        clearDomain: mockClearDomain,
    };
    const manager = new ManualCompactionManager({
        registry,
        conditions: {getHideStartDepth: (...args: unknown[]) => mockGetHideStartDepth(...args)},
        sessionKkv: new Proxy(sessionKkv, {get: (target, prop) => target[prop as string] ?? jest.fn()}),
        messages: {
            listMessageHeadersBySession: jest.fn(async () => []),
            listBySessionFromSeq: jest.fn(async () => ({kind: 'completed' as const, value: []})),
            hideRange: mockHideRange,
        },
    });
    return {manager, registry, sessionKkv};
}

describe('ManualCompactionService（r3-orc-1，R21 端上壳）', () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    it('成功：onSucceeded 先于 onFinally，outcome 如实透传', async () => {
        mockRunManualCompaction.mockResolvedValue({kind: 'completed', value: {ok: true}});
        const order: string[] = [];
        await new ManualCompactionService(stubDeps()).run({projectId: 'p', sessionId: 's-ok'}, {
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
        const onSucceeded = jest.fn();
        const onFailed = jest.fn();
        const onFinally = jest.fn();
        await new ManualCompactionService(stubDeps()).run({projectId: 'p', sessionId: 's-fail'}, {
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
        const onFailed = jest.fn();
        const onFinally = jest.fn();
        await new ManualCompactionService(stubDeps()).run({projectId: 'p', sessionId: 's-throw'}, {
            onFailed,
            onFinally,
        });
        expect(onFailed).toHaveBeenCalledWith(boom);
        expect(onFinally).toHaveBeenCalledWith({ok: false, error: boom});
    });

    it('成功尾巴自身抛错：补一次 onFailed；onFinally 不跑（旧码同样不跑 load()）', async () => {
        mockRunManualCompaction.mockResolvedValue({kind: 'completed', value: {ok: true}});
        const boom = new Error('tail boom');
        const onFailed = jest.fn();
        const onFinally = jest.fn();
        await new ManualCompactionService(stubDeps()).run({projectId: 'p', sessionId: 's-tail'}, {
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
        const onFinally = jest.fn();
        await new ManualCompactionService(stubDeps()).run({projectId: 'p', sessionId: 's-tailfail'}, {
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
        const onFinally = jest.fn();
        await new ManualCompactionService(stubDeps()).run({projectId: 'p', sessionId: 's-tailboom'}, {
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
        mockClearDomain.mockResolvedValue(undefined);
    });

    it('T-CR7：编排层是手动入口，压缩必须收到 trigger:"manual"（manual 清 rule_snapshot + file_cache 两域）', async () => {
        // 少了 trigger，core 走默认 auto 分支**不清** `rule_snapshot` /
        // `file_cache` 两域——手动压缩后 workplace 块仍吃旧快照，新文件不进清单，
        // 且这件事在编排层没有任何报错，属于静默失效，故在此钉死。
        // 断言对象搬核心（T8）：trigger 的可见效果 = 压缩本体清两域（auto 不清），
        // 以 `clearDomain` 逐域断言替代旧「runCompaction options 形状」断言。
        const {manager} = stubCoreManager();
        await manager.runManualCompaction({projectId: 'p', sessionId: 's-manual'});
        expect(mockClearDomain).toHaveBeenCalledWith('s-manual', 'rule_snapshot');
        expect(mockClearDomain).toHaveBeenCalledWith('s-manual', 'file_cache');
        expect(mockClearDomain).toHaveBeenCalledTimes(2);
    });

    it('getHideStartDepth 抛错：压缩本体不被调，错误透传 onFailed（核心 catch 转码 AppError、cause 挂原错误）', async () => {
        const boom = new Error('evaluator boom');
        mockGetHideStartDepth.mockRejectedValue(boom);
        const onFailed = jest.fn();
        const {manager} = stubCoreManager();
        await new ManualCompactionService({compactionRepo: manager as unknown as ManualCompactionServiceDeps['compactionRepo']}).run({projectId: 'p', sessionId: 's-depth'}, {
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
        const onSucceeded = jest.fn();
        const onFailed = jest.fn();
        const onFinally = jest.fn();

        const outcome = await new ManualCompactionService({compactionRepo: manager as unknown as ManualCompactionServiceDeps['compactionRepo']}).run({projectId: 'p', sessionId}, {onSucceeded, onFailed, onFinally});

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
        const outcome = await new ManualCompactionService({compactionRepo: manager as unknown as ManualCompactionServiceDeps['compactionRepo']}).run({projectId: 'p', sessionId}, {});
        expect(outcome.kind).toBe('cancelled');
        expect(() => registry.abort(ABORT_KEY.compaction(sessionId))).not.toThrow();
    });

    it('getHideStartDepth 返回已知失败：onFailed 收到 err、不抛（业务失败不走取消通道）', async () => {
        const depthError = new Error('depth read failed');
        mockGetHideStartDepth.mockResolvedValue({ok: false, error: depthError});
        const onFailed = jest.fn();
        const onFinally = jest.fn();
        const {manager} = stubCoreManager();
        await new ManualCompactionService({compactionRepo: manager as unknown as ManualCompactionServiceDeps['compactionRepo']}).run({projectId: 'p', sessionId: 's-depth-result'}, {onFailed, onFinally});
        expect(onFailed).toHaveBeenCalledWith(depthError);
        expect(onFinally).toHaveBeenCalledWith({ok: false, error: depthError});
        expect(mockHideRange).not.toHaveBeenCalled();
        expect(mockClearDomain).not.toHaveBeenCalled();
    });
});

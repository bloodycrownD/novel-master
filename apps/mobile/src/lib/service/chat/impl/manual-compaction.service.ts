/**
 * 手动压缩编排：runCompaction → UI 尾巴（与置位同口径，2026-10-07）。
 *
 * 2026-10-07 起不再做「token 精确预热」（旧版 runCompactionWithTokenWarm 在
 * runCompaction 成功后同步 await 一轮完整解析暖 L1，为消 2026-09-30 拍板的
 * `gpt ≈` 跳变）：v1.5.39 起手动压缩清 `rule_snapshot` + `file_cache` 两域，
 * 预热变成全量冷组装（清单重评估 + 逐文件读盘 + inflate + 回填 deflate），
 * 全被压在「压缩完成」toast 之前，真机卡顿实锤。用户重新拍板：置位与压缩
 * 同路径——核心操作落库即返回，chip 读数交给常规两阶段刷新（估算首帧 +
 * 后台精确升级）自然跟进，跳变与短暂旧值可接受。
 *
 * @module lib/service/chat/impl/manual-compaction.service
 */

import {DefaultCompactionRunService} from '@novel-master/core/service/compaction-conditions';
import {ABORT_KEY} from '@novel-master/core/model/abort';
import {AbortScopeFactory} from '@novel-master/core/common';
import type {Interrupt, Outcome} from '@novel-master/core/common';
import type {ManualCompactionHooks, ManualCompactionService as ManualCompactionServicePort, ManualCompactionServiceDeps} from '../port/manual-compaction.port';

/** 中断 → Outcome 四分支的短路形态（completed / failed 不在这里产生）。 */
function interrupted(hit: Interrupt): Outcome<never> {
    return hit.kind === 'cancelled' ? {kind: 'cancelled', reason: hit.reason} : {kind: 'replaced'};
}

// nm-style: keep-public — 登记行 manualCompaction 的工厂（registry.ts 唯一消费，spec §3.2）
export function createManualCompaction(deps: ManualCompactionServiceDeps): ManualCompactionServicePort {
    return {
        run: async (scope: {readonly projectId: string; readonly sessionId: string}, hooks: ManualCompactionHooks = {}): Promise<Outcome<void>> => {
            const {sessionId} = scope;
            // AbortScope 与业务参数 `scope` 撞名：按 spec 约定命名为 abortScope。
            const abortScope = AbortScopeFactory.create();
            deps.abortRegistry.register(ABORT_KEY.compaction(sessionId), abortScope);
            let work: Outcome<boolean> | null = null;
            // `null` 表示「压缩本体明确返回失败」（无错误详情）；`{error}` 表示抛错。
            let failure: {readonly error: unknown} | null = null;
            try {
                // 入口检查点；之后只到 hide 开始前还有一个可中断点。
                const entry = abortScope.checkpoint();
                if (entry != null) {
                    work = interrupted(entry);
                } else {
                    const hiddenDepth = await deps.compactionConditionEvaluator.getHideStartDepth();
                    if (!hiddenDepth.ok) {
                        // 读深度失败（错误通道迁移四期）：与抛错出口同收场（error 非空），
                        // UI 尾巴按「压缩链抛错」口径处理。
                        work = {kind: 'failed', error: hiddenDepth.error};
                    } else {
                        // hide 前最后一道检查点：hide → invalidate → KKV 清理整段不可中断
                        // （中途抛错会留下「消息已隐藏、缓存未清」的半应用态）。
                        const beforeHide = abortScope.checkpoint();
                        if (beforeHide != null) {
                            work = interrupted(beforeHide);
                        } else {
                            const compactionDeps = {sessionKkv: deps.sessionKkv, messages: deps.messages};
                            // `trigger:"manual"`：手动压缩要清该会话 KKV 的 `rule_snapshot` +
                            // `file_cache` 两域，下一次拼提示词时 workplace 块按当前工作区重评估
                            // （自动压缩刻意**不清**——agent 回合中段要保住「回合内前缀冻结」）。
                            // ⚠️ 这行硬写 manual 依赖「本编排只服务手动入口」这一前置（见上 JSDoc
                            // 首行）：将来接自动压缩必须先加 trigger 透传参数，不得沿用。
                            const compactionOptions = {sessionId, hideStartDepth: hiddenDepth.value, trigger: 'manual' as const};
                            const result = await DefaultCompactionRunService.runCompaction(compactionDeps, compactionOptions);
                            // `completed.value` 是压缩本体自己的 `ok`——「明确返回失败」仍是
                            // 完成态的一部分（不是 failed，保留 `onFailed(undefined)` 的既有语义）。
                            work = {kind: 'completed', value: result.ok};
                        }
                    }
                }
            } catch (error) {
                failure = {error};
            } finally {
                deps.abortRegistry.unregister(ABORT_KEY.compaction(sessionId), abortScope);
                abortScope.dispose();
            }
            if (work != null && (work.kind === 'cancelled' || work.kind === 'replaced')) {
                try {
                    await hooks.onFinally?.({ok: false, error: undefined});
                } catch {
                    // 清理尾巴自身抛错不掩盖取消语义。
                }
                return work;
            }
            const ok = work?.kind === 'completed' ? work.value : false;
            // 失败原因优先取本地 catch 的异常；否则取压缩本体报的 failed error
            let outcomeError: unknown;
            if (failure != null) {
                outcomeError = failure.error;
            } else if (work?.kind === 'failed') {
                outcomeError = work.error;
            } else {
                outcomeError = undefined;
            }
            const outcome = {ok, error: outcomeError};
            try {
                if (ok) {
                    await hooks.onSucceeded?.();
                } else {
                    await hooks.onFailed?.(outcome.error);
                }
                await hooks.onFinally?.(outcome);
            } catch (error) {
                // 尾巴自身抛错：与旧手工副本同款收口——成功分支的尾巴抛错时补一次失败提示
                // （失败分支的尾巴抛错则不再提示，否则会连弹两条）。这次兜底提示自身再包
                // 一层 try/catch：它是「业务失败不外抛」契约的最后一道出口，再抛出去调用方
                // 的 void 就变 unhandled rejection 了。
                if (ok) {
                    try {
                        await hooks.onFailed?.(error);
                    } catch {
                        // 兜底的兜底：吞掉，无处再报也不该再报。
                    }
                }
            }
            return {kind: 'completed', value: undefined};
        },
    };
}

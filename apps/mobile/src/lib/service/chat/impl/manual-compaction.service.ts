/**
 * 手动压缩编排（实现）：abort 登记/分检查点/读深度/`runCompaction(trigger:'manual')`
 * 编排（R21）已下沉核心 `runManualCompaction`（裁决 G：trigger 内定核心，取消
 * 承诺与「hide → 失效 → 清域」不可中断尾段随编排迁核心管理器），本类是端上
 * 壳：核心 `Outcome<{ok}>` 四态映射回现有 hooks 尾巴——取消只跑 onFinally、
 * 压缩本体明确失败收 onFailed(undefined)、抛错收 onFailed(error)，尾巴自身
 * 抛错的兜底收口逐字保留。端口见 `../port/manual-compaction.port.ts`。
 *
 * @module lib/service/chat/impl/manual-compaction.service
 */

import type {Outcome} from '@novel-master/core/common';
import type {CompactionRunService} from '@novel-master/core/service/compaction-conditions';
import type {ManualCompactionHooks, ManualCompactionService as ManualCompactionServicePort} from '../port/manual-compaction.port';

/** ManualCompactionService 的声明式依赖（成员名 = 登记表条目名 compactionRepo，spec §3.2 #2）。 */
export interface ManualCompactionServiceDeps {
    /** core 压缩执行服务的仓储行包装（R21 手动压缩编排单源；取消经核心 cancelManualCompaction 成员）。 */
    readonly compactionRepo: CompactionRunService;
}

// nm-style: keep-public — 跨层唯一入口薄门面（§4.1）：聊天页/详情页两个压缩入口
// 经登记行 manualCompaction 触达的唯一通道，hooks→Outcome 映射是端上仅存的语义。
export class ManualCompactionService implements ManualCompactionServicePort {
    constructor(private readonly deps: ManualCompactionServiceDeps) {}

    async run(scope: {readonly projectId: string; readonly sessionId: string}, hooks: ManualCompactionHooks = {}): Promise<Outcome<void>> {
        const outcome = await this.deps.compactionRepo.runManualCompaction({projectId: scope.projectId, sessionId: scope.sessionId});
        if (outcome.kind === 'cancelled' || outcome.kind === 'replaced') {
            try {
                await hooks.onFinally?.({ok: false, error: undefined});
            } catch {
                // 清理尾巴自身抛错不掩盖取消语义。
            }
            return outcome;
        }
        // `ok` 为假时 `error` 仍是 `undefined` 表示「压缩本体明确返回失败」（无错误
        // 详情）；非 `undefined` 表示压缩链抛错。两种失败出口的 UI 收场不同（详情页的
        // `load()` 只在前者之后跑），原样透传（port 类型 ManualCompactionOutcome）。
        const ok = outcome.kind === 'completed' ? outcome.value.ok : false;
        const tail = {ok, error: outcome.kind === 'failed' ? outcome.error : undefined};
        try {
            if (ok) {
                await hooks.onSucceeded?.();
            } else {
                await hooks.onFailed?.(tail.error);
            }
            await hooks.onFinally?.(tail);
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
    }
}

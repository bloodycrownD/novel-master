/**
 * 手动压缩编排管理器（登记行 manualCompactionManager，行体 = new 本类）：
 * 逻辑逐字来自 lib/service/chat/impl/manual-compaction.service.ts 的
 * ManualCompactionService（同层依赖整改②：该服务被 chatMessages 行取用且自身
 * 有 hooks→Outcome 映射逻辑，编排体搬进管理器；原 manualCompaction 服务行保留
 * 并改成逐方法转调本类）。依赖经取值属性现取（登记行 compactionRepository），构造期
 * 不攥任何实例。
 *
 * abort 登记/分检查点/读深度/`runCompaction(trigger:'manual')` 编排（R21）已
 * 下沉核心 `runManualCompaction`（裁决 G），本类是端上壳：核心
 * `Outcome<{ok}>` 四态映射回现有 hooks 尾巴——取消只跑 onFinally、压缩本体
 * 明确失败收 onFailed(undefined)、抛错收 onFailed(error)，尾巴自身抛错的兜底
 * 收口逐字保留。
 *
 * @module lib/manager/manual-compaction.manager
 */
import type {SessionScope} from '@novel-master/core/model/session';
import type {Outcome} from '@novel-master/core/common';
import {Container} from '@/lib/container';
import type {ManualCompactionHooks} from '@/lib/service/chat/port/manual-compaction.port';

export class ManualCompactionManager {
    // core 压缩执行服务（登记行 compactionRepository，R21 手动压缩编排单源）：取值属性，run 调用时才查登记表。
    private get compactionRepository() {
        return Container.get('compactionRepository');
    }

    async run(scope: SessionScope, hooks: ManualCompactionHooks = {}): Promise<Outcome<void>> {
        const outcome = await this.compactionRepository.runManualCompaction({projectId: scope.projectId, sessionId: scope.sessionId});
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

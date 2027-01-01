/**
 * 进程内取消登记表：按字符串 key（由 `ABORT_KEY` 生成）索引能按停的句柄。各域的长任务管理器
 * （用量统计、云同步、手动压缩、备份/数据库维护、agent 一轮运行）各自持有一个实例，不共享。
 *
 * 实例（Map）各进程独立，字符串相同不冲突；所有查询/中断对未注册 key 静默 no-op。
 *
 * @module domain/component/abort/abort-registry
 */

import type { InFlightRequest } from "@/api/common/cancel/in-flight-request.js";

/** 能按停的句柄：站点交出的在途请求本身就满足。 */
export type AbortHandle = Pick<InFlightRequest<unknown>, "abort">;

export class AbortRegistry {
    private readonly handles = new Map<string, AbortHandle>();

    /** 无条件登记；同一 key 再次 register 会覆盖前一条记录（覆盖式登记语义）。 */
    register(key: string, handle: AbortHandle): void {
        this.handles.set(key, handle);
    }

    /** 原子 claim：key 已存在返回 false 且不覆盖（spec §二命名：抢占式占用）。 */
    tryRegister(key: string, handle: AbortHandle): boolean {
        if (!this.handles.has(key)) {
            this.handles.set(key, handle);
            return true;
        }
        return false;
    }

    /** 调句柄的 `abort()`；key 不存在静默 no-op，记录保留到 `unregister`。 */
    abort(key: string): void {
        // 不删记录：删除交给 finally 的 unregister，避免 abort 与反注册的时序竞态。
        this.handles.get(key)?.abort();
    }

    /** 只移除同一句柄（引用比对），防误删覆盖后的新句柄。 */
    unregister(key: string, handle: AbortHandle): void {
        if (this.handles.get(key) === handle) {
            this.handles.delete(key);
        }
    }

    /** 该 key 当前是否登记（「在途」判定：起工时登记、落定时反注册）。 */
    has(key: string): boolean {
        return this.handles.has(key);
    }
}

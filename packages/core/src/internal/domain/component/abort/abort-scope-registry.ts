/**
 * 进程内取消注册表（具体类）：按字符串 key（由 `ABORT_KEY` 工厂生成）索引 `AbortScope`。
 *
 * 实例（Map）各进程独立，字符串相同不冲突；所有查询/中断对未注册 key 静默 no-op。
 * 原接口 + Map 薄封装工厂（abort-registry.port.ts / create-abort-registry.ts）合并为
 * 本类——内存登记不是可替换的 IO，不做接口与实现分离。
 *
 * @module domain/component/abort/abort-scope-registry
 */

import type { AbortScope } from "@/api/common/cancel/abort-scope.js";
import type { AbortReason } from "@/api/common/errors/outcome.js";

/** CoreSet 成员标注端口（存储名单守卫：装配集合成员类型不得写实现类名 AbortRegistry）。
 * 进程内 Map 簿记不做实现分离（见类注释），本接口只作行表标注类型，实现恒为本类。 */
export interface AbortRegistryPort {
    register(key: string, scope: AbortScope): void;
    tryRegister(key: string, scope: AbortScope): boolean;
    abort(key: string, reason?: AbortReason): void;
    unregister(key: string, scope: AbortScope): void;
    has(key: string): boolean;
}

export class AbortRegistry implements AbortRegistryPort {
    private readonly scopes = new Map<string, AbortScope>();

    /** 无条件登记；同一 key 再次 register 会覆盖前一条记录（既有 AgentAbortRegistry 语义）。 */
    register(key: string, scope: AbortScope): void {
        this.scopes.set(key, scope);
    }

    /** 原子 claim：key 已存在返回 false 且不覆盖（spec §二命名：抢占式占用）。 */
    tryRegister(key: string, scope: AbortScope): boolean {
        if (this.scopes.has(key)) {
            return false;
        }
        this.scopes.set(key, scope);
        return true;
    }

    /** 默认 `"user-stop"`；key 不存在静默 no-op，记录保留到 `unregister`。 */
    abort(key: string, reason: AbortReason = "user-stop"): void {
        // 不删记录：删除交给 finally 的 unregister，避免 abort 与反注册的时序竞态。
        this.scopes.get(key)?.abort(reason);
    }

    /** 只移除同一实例（引用比对），防误删新 scope。 */
    unregister(key: string, scope: AbortScope): void {
        if (this.scopes.get(key) === scope) {
            this.scopes.delete(key);
        }
    }

    /** 该 key 当前是否登记：两端 runtime 把本实例直接暴露为 `runtime.abortRegistry`（desktop runtime/types.ts:89、mobile runtime.port.ts:90），IPC 停止链与 mobile service 层的在途查询读口。 */
    has(key: string): boolean {
        return this.scopes.has(key);
    }
}

/** 既有公开入口（api/abort 导出符号面不变）：`AbortRegistryFactory.create()` 构造实例。 */
export const AbortRegistryFactory = { create: (): AbortRegistry => new AbortRegistry() };

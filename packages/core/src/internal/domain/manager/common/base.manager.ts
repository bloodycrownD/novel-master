/**
 * 管理器基类：依赖经取件口容器取（取值属性、用到才取）。默认容器是核心容器
 * CoreContainer；进了事务范围名单的行（CORE_SCOPE_KEYS），事务范围容器造出事务内
 * 实例后经 bindContainer 把容器换成自己——同一个方法在事务内实例上跑就落在事务
 * 连接上，在事务外实例上跑就是普通语句，方法签名里不带事务参数。transactional 收口
 * 「事务内实例直接执行、事务外实例开事务后取事务内实例执行」这段共用骨架；子类声明
 * 受保护的只读字段 `row` 写自己的行名，值必须等于它在 core-rows.ts 里的行名。
 *
 * @module domain/manager/common/base.manager
 */

import { assert } from "@/api/common/util/assert.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { Completed, Failed, Outcome } from "@/api/common/errors/outcome.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import type { Pickup, ScopeAware } from "@/api/registry/core-container.js";
import { Transactional } from "@/internal/infra/tdbc/transactional.js";

type ManagerRowName = Parameters<Pickup["get"]>[0];

export abstract class BaseManager implements ScopeAware {
    /** 本类在登记行表里的行名（约定：类名首字母小写）；开事务时凭它从事务容器里取事务内实例。 */
    protected abstract readonly row: string;

    protected container: Pickup = CoreContainer;

    // nm-style: keep-public — 事务范围容器按行名造出事务内实例后调它（LazyRegistry.openScoped，按结构类型调，查不到具名引用）
    bindContainer(container: Pickup): void {
        this.container = container;
    }

    /** 事务内实例直接执行核心逻辑；事务外实例开事务后取事务内实例执行（行名取子类声明的 row，行值可能是工厂函数）。 */
    protected async transactional<T>(run: (self: this) => Promise<Result<T, AppError>>): Promise<Result<T, AppError>> {
        return Outcome.toResult(await this.transactionalOutcome(async (self) => {
            const result = await run(self);
            return result.ok ? new Completed(result.value) : new Failed(result.error);
        }));
    }

    /** 可能被中断的操作（带 hooks 的长任务）走这条：回调返回 Outcome 四分支，事务按非 completed 分支回滚并原样交还。 */
    protected async transactionalOutcome<T>(run: (self: this) => Promise<Outcome<T>>): Promise<Outcome<T>> {
        const rowName = this.row as ManagerRowName;
        if (this.container === CoreContainer) {
            assert(rowName != null, `BaseManager.transactional: ${this.row} 未登记进行表`);
            return Transactional.execute(async (scope) => {
                const row: unknown = scope.get(rowName);
                const self = (typeof row === "function" ? (row as () => unknown)() : row) as this;
                return run(self);
            });
        }
        return run(this);
    }
}

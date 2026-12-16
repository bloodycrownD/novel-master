/**
 * 管理器基类：依赖经取件口容器取（对象装配拍板②，取值属性、用到才取）。默认容器是
 * 核心容器 CoreContainer；进了事务范围名单的行（CORE_SCOPE_KEYS），事务范围容器造出
 * 事务内实例后经 bindContainer 把容器换成自己——同一个方法在事务内实例上跑就落在
 * 事务连接上，在事务外实例上跑就是普通语句，方法签名里不带事务参数。
 *
 * @module domain/manager/common/manager-base.manager
 */

import { CoreContainer } from "@/api/registry/core-container.js";
import type { Pickup, ScopeAware } from "@/api/registry/core-container.js";

export abstract class ManagerBase implements ScopeAware {
    protected container: Pickup = CoreContainer;

    // nm-style: keep-public — 事务范围容器按行名造出事务内实例后调它（LazyRegistry.openScoped，按结构类型调，查不到具名引用）
    bindContainer(container: Pickup): void {
        this.container = container;
    }
}

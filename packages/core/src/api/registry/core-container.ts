/**
 * 核心包内部取件口（di 方案名字表「取件口」）：核心包内部的管理器、仓储、基础设施
 * 经 `CoreContainer.get(名字)` 在类内部取依赖，键 = `keyof CoreSet`（含条目、行与
 * 内部行）。持有者形态：core-services.ts 造出登记表实例后 `bindCoreContainer` 把
 * 自己交出去——本文件不引 core-rows，类与行表不成环；也不进 api/registry/index.ts
 * 出口，只给核心包内部经深路径引用（应用只能用 CoreServices）。
 *
 * 事务范围容器是取件口的另一个实现（RepositoryManager.execute 的回调收到它）：
 * 名单内的行（CORE_SCOPE_KEYS）按行名取到事务内实例，实例经 bindContainer 把自己的
 * 取件口换成该容器——事务内实例与事务外实例是两个对象，方法签名里不再需要事务参数。
 *
 * @module api/registry/core-container
 */
import { assert } from "@/api/common/util/assert.js";
import type { TdbcConnection } from "@/api/driver/tdbc.js";
import type { CoreSet } from "./core-set.port.js";

/** 取件口：按行名取件的最小形态。默认容器是 CoreContainer，事务范围容器是另一个实现。 */
export interface Pickup {
    get<K extends keyof CoreSet>(name: K): CoreSet[K];
}

/** 能进事务范围的行：实例造出来后把取件口换成事务范围容器。 */
export interface ScopeAware {
    bindContainer(container: Pickup): void;
}

/** 登记表交给内部取件口的形态：取件，外加按行表现造事务内实例。 */
export interface ContainerRegistry extends Pickup {
    /** 按行表现造一个事务内实例（不缓存、不进条目）：行不在范围名单里返回 undefined；仓储行用传入的事务连接 new，其余行换取件口。 */
    openScoped<K extends keyof CoreSet>(name: K, container: Pickup, conn: TdbcConnection): CoreSet[K] | undefined;
}

// nm-style: keep-top-let — 方案「核心代码」点名的持有者形态：模块级可变槽由 bindCoreContainer 在登记表实例构造后装入，不存在更早的初始化时点（对象槽会让每个读件点多一层间接）。
let registry: ContainerRegistry | undefined;

// nm-style: keep-bare: 方案「核心代码」点名的导出形态——单函数持有者写入位，与 CoreContainer 取件对象并列（收进 namespace 会改方案点名的 API 名字）
/** 由 core-services.ts 在造出登记表实例后调用一次（freshCore 建代时重绑同一实例，幂等）。 */
export function bindCoreContainer(target: NonNullable<typeof registry>): void {
    registry = target;
}

/** 核心包内部取件口：应用取不到（CoreServices 的取件口不认内部行），只给核心包内部的类经深路径引用。 */
export const CoreContainer = {
    get<K extends keyof CoreSet>(name: K): CoreSet[K] {
        // 没绑就取件是装配错误：AssertionError（core-services 未装载就有人先引了本模块）。
        assert(registry != null, "CoreContainer 未绑定：登记表实例尚未经 bindCoreContainer 交入");
        return registry.get(name);
    },
    /** 事务范围容器造事务内实例用（RepositoryManager.execute）；名单外的行返回 undefined。 */
    openScoped<K extends keyof CoreSet>(name: K, container: Pickup, conn: TdbcConnection): CoreSet[K] | undefined {
        assert(registry != null, "CoreContainer 未绑定：登记表实例尚未经 bindCoreContainer 交入");
        return registry.openScoped(name, container, conn);
    },
};

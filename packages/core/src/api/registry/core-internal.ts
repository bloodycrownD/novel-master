/**
 * 核心包内部取件口（di 方案名字表「取件口」）：核心包内部的管理器、仓储、基础设施
 * 经 `CoreInternal.get(名字)` 在类内部取依赖，键 = `keyof CoreSet`（含条目、行与
 * 内部行）。持有者形态：core-services.ts 造出登记表实例后 `bindCoreInternal` 把
 * 自己交出去——本文件不引 core-rows，类与行表不成环；也不进 api/registry/index.ts
 * 出口，只给核心包内部经深路径引用（应用只能用 CoreServices）。
 *
 * @module api/registry/core-internal
 */
import { assert } from "@/api/common/assert.js";
import type { CoreSet } from "./core-set.port.js";

// nm-style: keep-top-let — 方案「核心代码」点名的持有者形态：模块级可变槽由 bindCoreInternal 在登记表实例构造后装入，不存在更早的初始化时点（对象槽会让每个读件点多一层间接）。
let registry: { get<K extends keyof CoreSet>(name: K): CoreSet[K] } | undefined;

// nm-style: keep-bare: 方案「核心代码」点名的导出形态——单函数持有者写入位，与 CoreInternal 取件对象并列（收进 namespace 会改方案点名的 API 名字）
/** 由 core-services.ts 在造出登记表实例后调用一次（freshCore 建代时重绑同一实例，幂等）。 */
export function bindCoreInternal(target: NonNullable<typeof registry>): void {
    registry = target;
}

/** 核心包内部取件口：应用取不到（CoreServices 的取件口不认内部行），只给核心包内部的类经深路径引用。 */
export const CoreInternal = {
    get<K extends keyof CoreSet>(name: K): CoreSet[K] {
        // 没绑就取件是装配错误：AssertionError（core-services 未装载就有人先引了本模块）。
        assert(registry != null, "CoreInternal 未绑定：登记表实例尚未经 bindCoreInternal 交入");
        return registry.get(name);
    },
};

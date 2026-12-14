/**
 * 核心包登记表实例（`@novel-master/core/registry`）：一行一个对象，`get` 时
 * 才造，造过缓存，构造期成环抛 AssertionError（引擎 LazyRegistry 住
 * `api/common/registry`，经 `@novel-master/core/common` 转出）。行表见
 * core-rows.ts，装配集合类型见 core-set.port.ts。
 *
 * @module api/registry/core-services
 */

import { LazyRegistry } from "@/api/common/registry/lazy-registry.js";
import { bindCoreContainer } from "./core-container.js";
import { CORE_OPTIONAL_KEYS, CORE_SCOPE_KEYS, CORE_STICKY_KEYS, coreRows } from "./core-rows.js";
import type { CoreEntries, CoreRows, CoreSet } from "./core-set.port.js";

/** 应用拿到的取件口：只认对外行与条目，内部行（CoreContainerRows）不在名字范围内。 */
type CoreServicesHandle = Pick<LazyRegistry<CoreSet>, "install"> & {
    get<K extends keyof CoreRows | keyof CoreEntries>(name: K): (CoreEntries & CoreRows)[K];
    register<K extends keyof CoreRows | keyof CoreEntries>(name: K, value: (CoreEntries & CoreRows)[K]): void;
};

const coreRegistry = new LazyRegistry<CoreSet, CoreEntries>(coreRows, CORE_OPTIONAL_KEYS, CORE_STICKY_KEYS, CORE_SCOPE_KEYS);
// 方案「核心代码」：造出登记表实例后把实例交进内部取件口（CoreContainer 住 core-container.ts，
// 不进 index 出口）；常驻行名单（CORE_STICKY_KEYS）作第三参传入，install 换代不清这些行的缓存；
// 事务范围行名单（CORE_SCOPE_KEYS）作第四参传入，execute 回调里按行名取到事务内实例。
bindCoreContainer(coreRegistry);

export const CoreServices: CoreServicesHandle = coreRegistry;

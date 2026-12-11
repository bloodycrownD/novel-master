/**
 * 核心包登记表实例（`@novel-master/core/registry`）：一行一个对象，`get` 时
 * 才造，造过缓存，构造期成环抛 AssertionError（引擎 LazyRegistry 住
 * `api/common/registry`，经 `@novel-master/core/common` 转出）。行表见
 * core-rows.ts，装配集合类型见 core-set.port.ts。
 *
 * @module api/registry/core-services
 */

import { LazyRegistry } from "@/api/common/registry/lazy-registry.js";
import { coreRows } from "./core-rows.js";
import type { CoreSet } from "./core-set.port.js";

export const CoreServices = new LazyRegistry<CoreSet>(coreRows);

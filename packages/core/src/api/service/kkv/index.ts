/**
 * 模块级键值存储（KKV）服务出口（`@novel-master/core/service/kkv`）。
 *
 * 应用运行时经本子路径消费端口类型；实例是登记表行，经 `@novel-master/core/registry` 取
 * （createKkvService）。业务代码如果可以，优先使用 `PersistentState` /
 * `PersistentPreferences` 这类端口。
 *
 * @module api/service/kkv
 */

export type { KkvService } from "@/api/model/kkv/kkv.js";

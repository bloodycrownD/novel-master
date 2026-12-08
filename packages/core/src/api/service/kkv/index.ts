/**
 * 模块级键值存储（KKV）服务出口（`@novel-master/core/service/kkv`）。
 *
 * 应用运行时经本子路径消费端口类型；装配走 `@novel-master/core/factory`
 * （createKkvService）。业务代码如果可以，优先使用 `PersistentState` /
 * `PersistentPreferences` 这类端口。
 *
 * @module api/service/kkv
 */

export type { KkvService } from "@/internal/domain/model/kkv/kkv.js";

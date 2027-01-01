/**
 * 取消域数据契约出口（`@novel-master/core/model/abort`）：只有 `ABORT_KEY.*` 键空间常量。
 *
 * 在途请求（取消现场唯一的节点）走 `@novel-master/core/common` 的 `InFlightRequest`；统一错误构造器
 * `AbortError` 同在 `@novel-master/core/common`。登记表在核心内部（internal/domain/component/abort/），不出厂。
 *
 * @module api/model/abort
 */

export { ABORT_KEY } from "./abort-key.js";

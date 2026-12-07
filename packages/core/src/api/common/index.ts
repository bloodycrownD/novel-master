/**
 * 通用工具公开入口（`@novel-master/core/common`）：路径、时间、编码、序列化、
 * 事件、格式化、文案翻译等横向工具。
 *
 * 只放行 apps / 兄弟包实际具名引用的符号；`Arrays` / `Json` / `Xml` / `Hash` /
 * `Random` / `DecodeHtmlEntitiesOptions` / `TokenSourceBadge` /
 * `MessageDescriptor` / `MessageLike` / `MessageParams` 零外部引用，收敛回
 * internal/common（i18n 的 `MessageLike` 经 `@novel-master/core/i18n` 出）。
 *
 * @module api/common
 */

export { Coerce } from "../../internal/common/index.js";
export { Guards } from "../../internal/common/index.js";
export { Concurrency } from "../../internal/common/index.js";
export { Text } from "../../internal/common/index.js";
export { Number, STORAGE_BYTES } from "../../internal/common/index.js";
export { DateTime } from "../../internal/common/index.js";
export { Path } from "../../internal/common/index.js";
export { Encoding } from "../../internal/common/index.js";
export { Errors } from "../../internal/common/index.js";
export { Kkv } from "../../internal/common/index.js";
export { Release } from "../../internal/common/index.js";
export { UpdateCheck, type FetchFn, type UpdateCheckData } from "../../internal/common/index.js";
export { TokenFormat } from "../../internal/common/index.js";
export { FrontMatter } from "../../internal/common/index.js";
export { assert, AssertionError } from "../../internal/common/index.js";
export { createTranslator, type MessageCatalog } from "../../internal/common/index.js";

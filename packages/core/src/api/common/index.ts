/**
 * 通用工具公开出口（`@novel-master/core/common`）：路径、时间、编码、序列化、
 * 事件、格式化、文案翻译等横向工具，及错误通道、日志、i18n、env 开关、
 * SQL 模板解析、备份头格式断言与统一取消错误构造器（layer-exports-plan §3
 * cmn 段——原 `./errors` / `./log` / `./i18n` 键的全部符号并入本出口）。
 *
 * i18n 的两份生成文案目录不并进本 barrel（不拉 yaml）：仍走
 * `@novel-master/core/common/i18n/catalog/chat` 与
 * `@novel-master/core/common/i18n/catalog/settings` 两个固定深键。
 *
 * @module api/common
 */

// —— internal/common 横向工具段 ——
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
export { UpdateCheck, type FetchFn, type UpdateCheckData } from "../../internal/common/index.js";
export { TokenFormat } from "../../internal/common/index.js";
export { FrontMatter } from "../../internal/common/index.js";
export { assert, AssertionError } from "../../internal/common/index.js";
export { SimpleEventBus } from "../../internal/common/events.js";
export type { EventSubscription } from "../../internal/common/events.js";
export { SerializationParseText } from "../../internal/common/serialization/parse-text.js";
export { SerializationStringifyText } from "../../internal/common/serialization/stringify-text.js";

// —— 错误通道段（原 @novel-master/core/errors 面并入）——
export { Result } from "../../internal/errors/either.js";
// Interrupt 与 Outcome 同源（errors/outcome.ts 唯一权威定义处），
// 是 apps 的公开消费类型，随 Outcome 一起出公开面。
export { Outcome, type Interrupt } from "../../internal/errors/outcome.js";
export { AppError, AppErrorOps } from "../../internal/errors/app-error.js";
// ErrorGuards.domainOf 是域判定唯一入口；DOMAIN_RANGES 段表留在 errors/domain.ts，
// 供 core 内部守卫与 test 引用，不进公开面。
export { ErrorGuards } from "../../internal/errors/guards.js";
// ErrorKey / ErrorNumber 两个类型定义在 error-codes.ts；ErrorNumber 零外部引用，收敛回 internal。
export { ErrorCodes, type ErrorKey } from "../../internal/errors/error-codes.js";
// 统一取消错误构造器（layer-exports-plan 修订 B1①）：abort 桶注释本就承诺
// 错误判定走错误通道，构造器归 common 错误段。
export { AbortError } from "../../internal/infra/abort/create-abort-error.js";
// 取消作用域创建件（layer-exports 漏网归位）：apps 的业务 service / ipc 直接
// 消费 create / fromController / bailedInterrupt，不是装配输入，随 AbortError
// 同住取消段。
export { AbortScopeFactory } from "../../internal/domain/component/abort/create-abort-scope.js";
// 取消形状错误的判定件（layer-exports 漏网归位）：isAbortLikeError / isAborted 是
// 不带业务含义的取消机制件（11 个驱动包零消费，apps 业务 ipc / service 消费），
// 随 AbortError / AbortScopeFactory 同住取消段。
export { RequestAbort } from "../../internal/infra/llm-protocol/logic/request-abort.js";

// —— 日志段（原 @novel-master/core/log 面并入）——
// `Logger` 是 spec A1 公开面类型：mobile 端 `AppLog` 的导出推断类型
// 引用它，declaration emit 必须能具名（TS2883）。
export { LogFactory, LogFilePolicy } from "../../internal/infra/log/index.js";
export type { Logger, LogFileEntry, LogLevel, LogRecord } from "../../internal/infra/log/index.js";

// —— 文案翻译段（原 @novel-master/core/i18n 面并入）——
export { createTranslator, type MessageLike } from "../../internal/i18n/index.js";
export type { MessageCatalog } from "../../internal/common/index.js";
export { CORE_CATALOGS } from "../../internal/i18n/index.js";
export { ErrorMessage } from "../../internal/i18n/index.js";

// —— env 开关 / SQL 模板 / 备份头段 ——
export { userVfsUnifiedToolTurnFlag } from "../../internal/infra/config/user-vfs-unified-tool-turn.js";
/**
 * MyBatis 风格动态 SQL 模板解析（`#{...}` 与 `${...}`）。
 *
 * @remarks
 * `${name}` 会以原始字符串内联到 SQL，调用方必须自行做白名单或校验，避免注入风险。
 */
export { SqlTemplateParser } from "../../internal/infra/sql-template/index.js";
export { SqliteBackupHeader } from "../../internal/infra/db-backup/index.js";

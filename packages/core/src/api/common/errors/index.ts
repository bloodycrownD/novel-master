/**
 * 错误通道公开入口（`@novel-master/core/errors`；错误通道迁移三期 spec-3 §3.4）：
 * `Result` / `Outcome` / `AppError` 与码表。定义本体已从 internal/errors 平移进
 * 本目录，原 api/common/errors.ts 转发薄桶已并入本出口。
 *
 * 分工见总纲 §3.4/§3.5：`Result` 给纯计算（解析、校验、编译，不可能被中断），
 * `Outcome` 给「可能失败、也可能被中断」的操作（长循环、service、handler 的
 * doWork）；`AppError` 是唯一错误类，码表承载 message 模板；域判定走
 * `ErrorGuards.domainOf`（spec-3 §3.7），apps 不再感知任何 per-domain
 * Error 子类。
 *
 * `Interrupt` / `ErrorKey` 是 apps 的公开消费类型（type-only）：前者与
 * `Outcome` 同源、`public/abort` 约定从本入口取；后者是 desktop IPC 的
 * 码表 key 类型。`Ok` / `Err` 构造器与 `ResultWire` / `AbortReason` /
 * `ErrorDomain` / `ErrorNumber` 零外部引用，收敛回 internal（构造入口统一
 * 走 `Result` 命名空间，`DOMAIN_RANGES` 段表按 spec-3 §3.7 一直不进公开面）。
 *
 * @module api/common/errors
 */

export { Result } from "./result.js";
// Interrupt 与 Outcome 同源（errors/outcome.ts 唯一权威定义处），
// 是 apps 的公开消费类型，随 Outcome 一起出公开面（public/abort 注释承诺从 errors 取）。
export { Outcome, type Interrupt } from "./outcome.js";
export { AppError, AppErrorOps } from "./app-error.js";
// ErrorGuards.domainOf 是域判定唯一入口（spec-3 §3.7，实现随 guards 统一收进 errors/guards.ts）；
// DOMAIN_RANGES 段表留在 errors/domain.ts，供 core 内部守卫与 test 引用，不进公开面。
export { ErrorGuards } from "./error-guards.js";
// ErrorKey / ErrorNumber 两个类型定义在 error-codes.ts，不在 app-error.ts（spec-3 §3.4）；
// ErrorNumber 零外部引用，收敛回 internal。
export { ErrorCodes, type ErrorKey } from "./error-codes.js";
// 错误 → 文案 / Error 的归一（Errors 对象）。
export { Errors } from "./errors.js";

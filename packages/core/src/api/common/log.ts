/**
 * 日志公开入口（`@novel-master/core/log`）：工厂、文件落盘策略与记录类型。
 *
 * 只放行 apps / 兄弟包实际具名引用的符号；`LogSanitize` / `Logger` /
 * `LogFilePlan` / `LogDetail` / `LogSink` 零外部引用，收敛回
 * internal/infra/log，需要它们的测试直接经源文件相对路径导入。
 *
 * @module api/common/log
 */

export { LogFactory, LogFilePolicy } from "../../internal/infra/log/index.js";
export type { LogFileEntry, LogLevel, LogRecord } from "../../internal/infra/log/index.js";

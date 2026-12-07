/**
 * 存储配置有效性判定与恢复辅助（对外子入口的转出薄桶）。
 *
 * api 是声明面：实现本体住 internal/domain/component/agent/stored-config-validity/，
 * 本文件只做转出（出口面 = internal index 的 7 个符号，与重组前一致）。
 *
 * @module api/model/agent/stored-config-validity
 */

export * from "../../../../internal/domain/component/agent/stored-config-validity/index.js";

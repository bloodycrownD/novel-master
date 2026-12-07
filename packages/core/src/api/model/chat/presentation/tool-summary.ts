/**
 * 工具卡片摘要的对外展示件（`./domain/chat/presentation/tool-summary` 出口的转出薄桶）。
 *
 * api 是声明面：实现住 internal/domain/component/chat/presentation/tool-summary.ts。
 * 只转出有外部消费方的符号（mobile webview tool-logic.ts 转发 ToolSummary）。
 *
 * @module api/model/chat/presentation/tool-summary
 */

export { ToolSummary } from "../../../../internal/domain/component/chat/presentation/tool-summary.js";

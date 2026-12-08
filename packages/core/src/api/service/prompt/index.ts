/**
 * prompt 域服务出口（`@novel-master/core/service/prompt`）：组装 / 校验 /
 * 思考上下文 / 正文提取统一经服务方法（layer-exports-plan §3.2 prompt 行
 * H1 归位产物：§4-20 PromptAssembler → PromptAssemble、§4-70~75 六零件 →
 * PromptService）。数据契约走 `@novel-master/core/model/prompt`。
 *
 * @module api/service/prompt
 */

export type { PromptAssembleService } from "./port/prompt-assemble.port.js";
export { PromptAssemble } from "./impl/prompt-assemble.service.js";
export { PromptService } from "./impl/prompt.service.js";

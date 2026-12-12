/**
 * prompt 域服务出口（`@novel-master/core/service/prompt`）：组装 / 校验 /
 * 思考上下文 / 正文提取统一经服务方法（layer-exports-plan §3.2 prompt 行
 * H1 归位产物：§4-20 PromptAssembler → PromptAssemble、§4-70~75 六零件 →
 * PromptService）。对象装配：模块级单例 PromptAssemble / PromptService 删除，
 * 实例经登记表 promptAssemble / prompt 行取（promptOrchestration 行挂载编排
 * 见 impl/prompt-orchestration.service.ts）；数据契约走 `@novel-master/core/model/prompt`。
 *
 * @module api/service/prompt
 */

export type { PromptAssembleService } from "./port/prompt-assemble.port.js";
export type { PromptService } from "./port/prompt.port.js";
export { DefaultPromptAssembleService } from "./impl/prompt-assemble.service.js";
export { DefaultPromptService } from "./impl/prompt.service.js";
export { PromptOrchestration } from "./impl/prompt-orchestration.service.js";

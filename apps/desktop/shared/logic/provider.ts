/**
 * Desktop renderer 对 core 供应商域多层（`@novel-master/core/model/provider`、
 * `@novel-master/core/service/provider`、`@novel-master/core/driver/*`）的具名薄再导出。
 * 禁止 `export *`；禁止 ProviderServiceFactory 等工厂。
 *
 * core 侧选项表 label 已是 descriptor（G3.3）：本层经 `coreT` 翻译成 string
 * 再导出，renderer 消费点零改动。
 */

import { THINKING_LEVEL_SELECT_OPTIONS as CORE_THINKING_LEVEL_OPTIONS } from "@novel-master/core/model/provider";
import { coreT } from "./core-i18n.js";

export type { ModelSamplingParams, ThinkingLevel } from "@novel-master/core/model/provider";
export type { LlmProtocolKind } from "@novel-master/core/model/llm";

export { ProtocolSamplingDefaults } from "@novel-master/core/model/provider";

export const THINKING_LEVEL_SELECT_OPTIONS = CORE_THINKING_LEVEL_OPTIONS.map((option) => ({ ...option, label: coreT(option.label) }));

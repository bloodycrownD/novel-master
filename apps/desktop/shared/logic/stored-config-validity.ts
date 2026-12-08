/**
 * Desktop renderer 对 core 存储配置有效性面（@novel-master/core/service/agent 的
 * agentStoredConfigService）的具名薄再导出。
 * 禁止 `export *`。
 *
 * **禁止**再导出 `assess*Wire` / `resolveAgentDefinitionFromStorage`
 *（Steps 11–12 改走 IPC assessed DTO）。
 *
 * core 侧 label 值已是 descriptor（G3.1）：本层经 `coreT` 翻译成 string 再导出，
 * renderer 消费点零改动（UI 拿 string，行为不变）。
 */

import { agentStoredConfigService } from "@novel-master/core/service/agent";
import { coreT } from "./core-i18n.js";

export type { StoredConfigHealth } from "@novel-master/core/service/agent";

export const STORED_CONFIG_LABELS = {
    invalidTitle: coreT(agentStoredConfigService.storedConfigLabels.invalidTitle),
    reasonOutdatedVersion: coreT(agentStoredConfigService.storedConfigLabels.reasonOutdatedVersion),
    reasonRemovedFeature: coreT(agentStoredConfigService.storedConfigLabels.reasonRemovedFeature),
    reasonBrokenWire: coreT(agentStoredConfigService.storedConfigLabels.reasonBrokenWire),
    eventsRestoreAndSave: coreT(agentStoredConfigService.storedConfigLabels.eventsRestoreAndSave),
    eventsClearAndSave: coreT(agentStoredConfigService.storedConfigLabels.eventsClearAndSave),
    agentDelete: coreT(agentStoredConfigService.storedConfigLabels.agentDelete),
    agentOverwriteDefault: coreT(agentStoredConfigService.storedConfigLabels.agentOverwriteDefault),
    agentBack: coreT(agentStoredConfigService.storedConfigLabels.agentBack),
} as const;

export const AGENT_LIST_LABELS = {
    needsRepair: coreT(agentStoredConfigService.agentListLabels.needsRepair),
    maxSteps: (n: number): string => coreT(agentStoredConfigService.agentListLabels.maxSteps(n)),
    configInvalid: coreT(agentStoredConfigService.agentListLabels.configInvalid),
} as const;

export function storedConfigInvalidReason(code: Parameters<typeof agentStoredConfigService.storedConfigInvalidReason>[0]): string {
    return coreT(agentStoredConfigService.storedConfigInvalidReason(code));
}

export { agentStoredConfigService } from "@novel-master/core/service/agent";

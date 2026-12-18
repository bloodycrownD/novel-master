/**
 * 存储 agent 配置文案 descriptor 出口形状（§一表 4：`storedConfigLabels` 服务成员
 * 返回的 descriptor 原样包，宿主自译成 string 进 UI）。
 *
 * 键集 = internal `domain/manager/agent/agent-registry.manager.ts` 的 `STORED_CONFIG_LABELS`（面板
 * 九键）∪ `AGENT_LIST_LABELS`（列表三键）∪ `StoredConfigLabels.invalidReason` 映射。
 *
 * @module api/model/agent/stored-config-labels
 */

import type { CoreMessageDescriptor } from "@/api/common/i18n/keys.js";
import type { StoredConfigInvalidCode } from "./stored-config-assessment.js";

/** 失效面板与列表文案 descriptor 原样包（两端自译）。 */
export type StoredConfigLabelDescriptors = {
    /** 失效原因 → 用户可读说明 descriptor。 */
    readonly invalidReason: (code: StoredConfigInvalidCode) => CoreMessageDescriptor;
    readonly invalidTitle: CoreMessageDescriptor;
    readonly reasonOutdatedVersion: CoreMessageDescriptor;
    readonly reasonRemovedFeature: CoreMessageDescriptor;
    readonly reasonBrokenWire: CoreMessageDescriptor;
    readonly eventsRestoreAndSave: CoreMessageDescriptor;
    readonly eventsClearAndSave: CoreMessageDescriptor;
    readonly agentDelete: CoreMessageDescriptor;
    readonly agentOverwriteDefault: CoreMessageDescriptor;
    readonly agentBack: CoreMessageDescriptor;
    readonly needsRepair: CoreMessageDescriptor;
    readonly maxSteps: (n: number) => CoreMessageDescriptor;
    readonly configInvalid: CoreMessageDescriptor;
};

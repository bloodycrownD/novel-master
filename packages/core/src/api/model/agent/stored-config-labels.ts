/**
 * 存储 agent 配置文案 descriptor（面板九键、列表三键与失效原因映射；
 * 宿主经 `coreT` 自译成 string 进 UI）。
 *
 * @module api/model/agent/stored-config-labels
 */

import type { CoreMessageDescriptor } from "@/api/common/i18n/keys.js";
import type { StoredConfigInvalidCode } from "./stored-config-assessment.js";

/** 存储配置失效面板与操作按钮文案（Mobile / Desktop 共用）。 */
export const STORED_CONFIG_LABELS = {
    invalidTitle: { key: "label.agent.invalid_title" },
    reasonOutdatedVersion: { key: "label.agent.reason_outdated_version" },
    reasonRemovedFeature: { key: "label.agent.reason_removed_feature" },
    reasonBrokenWire: { key: "label.agent.reason_broken_wire" },
    eventsRestoreAndSave: { key: "label.agent.action_restore_and_save" },
    eventsClearAndSave: { key: "label.agent.action_clear_and_save" },
    agentDelete: { key: "label.agent.action_delete" },
    agentOverwriteDefault: { key: "label.agent.action_overwrite_default" },
    agentBack: { key: "label.agent.action_back" },
} as const satisfies Record<string, CoreMessageDescriptor>;

/** Agent 列表文案（含失效标签；基础项自表单层 ui-labels 并入）。 */
export const AGENT_LIST_LABELS = {
    needsRepair: { key: "label.agent.needs_repair" },
    maxSteps: (n: number): CoreMessageDescriptor => ({ key: "label.agent.max_steps", params: { n } }),
    configInvalid: { key: "label.agent.config_invalid" },
} as const;

/** 存储配置文案与失效原因映射（对象命名空间，前端可直接取 descriptor）。 */
export const StoredConfigLabels = {
    /** 失效原因 → 用户可读说明。 */
    invalidReason(code: StoredConfigInvalidCode): CoreMessageDescriptor {
        switch (code) {
            case "outdated_version":
                return STORED_CONFIG_LABELS.reasonOutdatedVersion;
            case "removed_feature":
                return STORED_CONFIG_LABELS.reasonRemovedFeature;
            case "broken_wire":
                return STORED_CONFIG_LABELS.reasonBrokenWire;
        }
    },
} as const;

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

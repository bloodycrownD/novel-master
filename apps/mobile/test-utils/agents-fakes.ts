/**
 * agents 域组件测试的公共替身件（§八 T7 槽填充物）：存储配置有效性判定与文案
 * descriptor 的桩。判定与文案的真源已收核心（§一表 2/4，红线 R8 descriptor 原样
 * 包、两端自译）——核心侧语义由 packages/core/test/agent/stored-config-validity.test.ts
 * 锁定；这里按 wire 形态同向甄别、按核心 labels.ts 键值回放 descriptor（键值是
 * i18n 契约，组件测试的断言文本不变），供 fakeServices('agents', …) 槽填充。
 */
import type {StoredConfigAssessment, StoredConfigLabelDescriptors} from '@novel-master/core/model/agent';

/** wire 形态同向甄别：name 非空白串且无 prompts.blocks 毒化向量判 valid（与核心判定同向）。 */
export function fakeAssessStoredConfig(raw: unknown): StoredConfigAssessment {
    const wire = raw as {name?: unknown; mode?: unknown; prompts?: {blocks?: unknown}};
    const nameOk = typeof wire.name === 'string' && wire.name.trim() !== '';
    const blocksPoisoned = typeof wire.prompts === 'object' && wire.prompts != null && 'blocks' in wire.prompts;
    if (!nameOk || blocksPoisoned) {
        return {status: 'invalid', code: 'broken_wire', message: ''};
    }
    return {status: 'valid', value: {name: wire.name, ...(wire.mode != null ? {mode: wire.mode as 'all' | 'primary' | 'subagent'} : {}), prompts: {persist: [], dynamic: []}}};
}

/** 核心 labels.ts 键值回放（键值 = i18n 契约）。 */
export function fakeStoredConfigLabels(): StoredConfigLabelDescriptors {
    return {
        invalidReason: code => ({key: code === 'outdated_version' ? 'label.agent.reason_outdated_version' : code === 'removed_feature' ? 'label.agent.reason_removed_feature' : 'label.agent.reason_broken_wire'}),
        invalidTitle: {key: 'label.agent.invalid_title'},
        reasonOutdatedVersion: {key: 'label.agent.reason_outdated_version'},
        reasonRemovedFeature: {key: 'label.agent.reason_removed_feature'},
        reasonBrokenWire: {key: 'label.agent.reason_broken_wire'},
        eventsRestoreAndSave: {key: 'label.agent.action_restore_and_save'},
        eventsClearAndSave: {key: 'label.agent.action_clear_and_save'},
        agentDelete: {key: 'label.agent.action_delete'},
        agentOverwriteDefault: {key: 'label.agent.action_overwrite_default'},
        agentBack: {key: 'label.agent.action_back'},
        needsRepair: {key: 'label.agent.needs_repair'},
        maxSteps: n => ({key: 'label.agent.max_steps', params: {n}}),
        configInvalid: {key: 'label.agent.config_invalid'},
    };
}

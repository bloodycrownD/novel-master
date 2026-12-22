/**
 * 存储 agent 配置失效文案的翻译壳（§一表 3/4）。
 *
 * descriptor 数据源已收核心（`@novel-master/core/model/agent` 的 `StoredConfigLabels` /
 * `STORED_CONFIG_LABELS` / `AGENT_LIST_LABELS`）：renderer 在装载智能体清单 / 编辑器时
 * 经 IPC 端点取回 descriptor 数据包，由本层 `coreT` 翻译进缓存（局部异步化定案）；
 * 同步渲染读缓存，行为面不变。默认模板覆盖走 `defaultDefinition` IPC 端点（核心 `AgentDefault`）。
 */

import { coreT } from "./core-i18n.js";
import type { StoredConfigLabelsDto } from "../ipc-types.js";

const labelCache: { current: StoredConfigLabelsDto | null } = { current: null };

/** 装载期一次：IPC 取回的 descriptor 数据包喂进缓存；同步翻译读这份缓存。 */
export function primeStoredConfigLabels(dto: StoredConfigLabelsDto): void {
    labelCache.current = dto;
}

function mustLabels(): StoredConfigLabelsDto {
    if (labelCache.current == null) {
        // nm-throw: keep — prime 前被读到属装配遗漏（翻译数据没装载就渲染），唯一出路是立刻抛错暴露时序缺陷；不设静默缺省兜底。
        throw new Error("stored-config labels 未装载：先经 ipcAgentRegistryStoredConfigLabels 取 descriptor 并 primeStoredConfigLabels");
    }
    return labelCache.current;
}

/** 失效面板与操作按钮文案（AgentEditorView 失效面板消费的四键）。 */
export function storedConfigLabelsI18n(): { invalidTitle: string; agentBack: string; agentOverwriteDefault: string; agentDelete: string; configInvalid: string } {
    const labels = mustLabels();
    return {
        invalidTitle: coreT(labels.invalidTitle),
        agentBack: coreT(labels.agentBack),
        agentOverwriteDefault: coreT(labels.agentOverwriteDefault),
        agentDelete: coreT(labels.agentDelete),
        configInvalid: coreT(labels.configInvalid),
    };
}

/** 失效原因 → 用户可读说明（按失效码取 descriptor 译文）。 */
export function storedConfigInvalidReason(code: keyof StoredConfigLabelsDto["invalidReason"]): string {
    return coreT(mustLabels().invalidReason[code]);
}

/**
 * 存储 agent 配置 wire 有效性判定结果（§一表 2：随 assessStoredConfig 服务成员
 * 对外的数据契约；宿主经 `StoredConfigLabels` descriptor 自译文案）。
 *
 * 形状与 internal `domain/model/agent/stored-config-health.ts` 的 `StoredConfigHealth<AgentDefinition>`
 * 结构同构（单一事实源在该类型，公开层是它落到 AgentDefinition 的具体形）。
 *
 * @module api/model/agent/stored-config-assessment
 */

import type { AgentDefinition } from "./agent-definition.js";

/** 失效原因分类（用户可见文案由 labels 映射）。 */
export type StoredConfigInvalidCode =
    | "outdated_version"
    | "broken_wire"
    | "removed_feature";

/** 存储 wire 有效性判定结果。 */
export type StoredConfigAssessment =
    | { readonly status: "valid"; readonly value: AgentDefinition }
    | {
            readonly status: "invalid";
            readonly code: StoredConfigInvalidCode;
            /** 技术细节，次要展示 */
            readonly message: string;
            readonly storedSchemaVersion?: number;
        };

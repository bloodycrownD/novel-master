/**
 * Scans workspace pointers referencing a saved model UUID.
 *
 * @module domain/provider/logic/find-saved-model-references
 */

import type { TdbcConnection } from "@/infra/tdbc/ports/connection.port.js";
import type { Row } from "@/infra/tdbc/types.js";
import { SqlTemplateParser } from "@/infra/sql-template/index.js";
import { TdbcTemplate } from "@/infra/tdbc/logic/template-helper.js";
import { KkvSql } from "@/infra/sql-template/generated/kkv.mapper.generated.js";
import { ChatProjectSql } from "@/infra/sql-template/generated/chat_project.mapper.generated.js";
import { ChatSessionSql } from "@/infra/sql-template/generated/chat_session.mapper.generated.js";
import { KEY_CURRENT_MODEL_ID, WORKSPACE_STATE_MODULE } from "@/service/persistent-state/impl/workspace-state-keys.js";
import { AGENTS_GLOBAL_DIR, FileAgentDefinitionRepository, projectAgentsDir } from "@/domain/agent/repositories/impl/file-based-agent-definition.repository.js";

const parser = new SqlTemplateParser();

interface ChatProjectRow extends Row {
    id: string;
    agent_config_json: string | null;
}

interface ChatSessionRow extends Row {
    id: string;
    agent_config_json: string | null;
}

export const SavedModelReferences = {
    /**
   * 安全解析一行 JSON；解析失败（存量脏数据）返回 null。
   *
   * ⚠️ 守卫因一条脏数据整体抛错 = 守卫失效（比不扫更糟），所以每个扫描段都必须包住。
   */
    safeParseRecord(raw: string | null): Record<string, unknown> | null {
        if (raw == null) {
            return null;
        }
        try {
            const parsed = JSON.parse(String(raw)) as unknown;
            if (parsed == null || typeof parsed !== "object" || Array.isArray(parsed)) {
                return null;
            }
            return parsed as Record<string, unknown>;
        } catch {
            return null;
        }
    },

    /**
   * Returns human-readable reference locations for {@link savedModelId}.
   * Empty when safe to delete.
   */
    async find(conn: TdbcConnection, savedModelId: string): Promise<string[]> {
        const refs: string[] = [];

        const kkvRows = await TdbcTemplate.query<{ value: string }>(conn, parser, KkvSql.getValueByKey, { module: WORKSPACE_STATE_MODULE, key: KEY_CURRENT_MODEL_ID });
        if (kkvRows.length > 0 && String(kkvRows[0]!.value).trim() === savedModelId) {
            refs.push("currentModelId");
        }

        // agent 定义文件段（变更点 31：`agent_definition` 表退役，扫表改扫文件）。
        // 清单来自 repository 的逐文件解析（YAML 解码含 schema 校验），解析失败的
        // 文件降级 invalid 并在此跳过——脏文件不炸整个守卫（沿用 safeParseRecord 纪律）。
        const agentRepo = new FileAgentDefinitionRepository(conn);
        const projectRows = await TdbcTemplate.query<ChatProjectRow>(conn, parser, ChatProjectSql.list, {});
        const agentLayers = [
            { layer: "global" as const, projectId: undefined as string | undefined, dir: AGENTS_GLOBAL_DIR },
            ...projectRows.map((row) => ({ layer: "project" as const, projectId: String(row.id), dir: projectAgentsDir(String(row.id)) })),
        ];
        for (const { layer, projectId, dir } of agentLayers) {
            for (const entry of await agentRepo.listEntries(layer, projectId)) {
                if (entry.kind !== "valid") continue; // 解析失败的文件跳过（守卫不丢）
                const model = entry.def.model;
                if (typeof model === "string" && model.trim() === savedModelId) {
                    refs.push(`agent_definition:${dir}/${entry.fileName}.yaml`);
                }
            }
        }

        const configRows = await TdbcTemplate.query<ChatProjectRow>(conn, parser, ChatProjectSql.listAgentConfigs, {});
        for (const row of configRows) {
            const config = SavedModelReferences.safeParseRecord(row.agent_config_json);
            if (config == null) {
                continue;
            }
            // ⚠️ chat_project 存的是 `{mode, definition:{model}}`——要在 definition 里再挖一层。
            const definition = config.definition;
            if (definition == null || typeof definition !== "object" || Array.isArray(definition)) {
                continue;
            }
            const model = (definition as Record<string, unknown>).model;
            if (typeof model === "string" && model.trim() === savedModelId) {
                refs.push(`chat_project:${String(row.id)}`);
            }
        }

        // 会话级 modelId 覆盖**只**存在这里：`chat_session` 表**没有** `model_id` 列，
        // 形态是顶层 `{agentId, modelId?}`（`SessionAgentConfig`）——
        // ⚠️ 与 chat_project 的嵌套形态不同，照抄它的取值路径会写成永远命不中的代码。
        const sessionRows = await TdbcTemplate.query<ChatSessionRow>(conn, parser, ChatSessionSql.listAgentConfigs, {});
        for (const row of sessionRows) {
            const config = SavedModelReferences.safeParseRecord(row.agent_config_json);
            if (config == null) {
                continue;
            }
            const model = config.modelId;
            if (typeof model === "string" && model.trim() === savedModelId) {
                refs.push(`chat_session:${String(row.id)}`);
            }
        }

        return refs;
    },
} as const;

/**
 * Scans workspace pointers referencing a saved model UUID.
 *
 * 纯解析段（safeParseRecord）在 `domain/component/provider/find-saved-model-references`；
 * 本模块是扫描编排（KKV / 项目表 / 会话表 / agent 定义文件，R1 向下引 repo 与 model）。
 *
 * @module domain/manager/provider/find-saved-model-references
 */

import type { TdbcConnection } from "@/infra/tdbc/ports/connection.port.js";
import type { Row } from "@/infra/tdbc/types.js";
import { SqlTemplateParser } from "@/infra/sql-template/index.js";
import { TdbcTemplate } from "@/infra/tdbc/logic/template-helper.js";
import { KkvSql } from "@/generated/sql/kkv/kkv.mapper.generated.js";
import { ChatProjectSql } from "@/generated/sql/chat/chat_project.mapper.generated.js";
import { ChatSessionSql } from "@/generated/sql/chat/chat_session.mapper.generated.js";
import { KEY_CURRENT_MODEL_ID, WORKSPACE_STATE_MODULE } from "@/domain/model/kkv/workspace-state-keys.js";
import { AGENTS_GLOBAL_DIR, projectAgentsDir } from "@/domain/repo/agent/impl/file-based-agent-definition.repository.js";
import type { AgentDefinitionRepository } from "@/domain/repo/agent/port/agent-definition.port.js";
import { SavedModelParse } from "@/domain/component/provider/find-saved-model-references.js";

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
   * Returns human-readable reference locations for {@link savedModelId}.
   * Empty when safe to delete.
   *
   * @param agentRepo agent 定义仓储（变更点 3 改注入：装配——RevisionAware 包装——
   * 由调用方完成，service 层装配点合法；本模块只消费 listEntries 只读面）。
   */
    async find(conn: TdbcConnection, savedModelId: string, agentRepo: Pick<AgentDefinitionRepository, "listEntries">): Promise<string[]> {
        const refs: string[] = [];

        const kkvRows = await TdbcTemplate.query<{ value: string }>(conn, parser, KkvSql.getValueByKey, { module: WORKSPACE_STATE_MODULE, key: KEY_CURRENT_MODEL_ID });
        if (kkvRows.length > 0 && String(kkvRows[0]!.value).trim() === savedModelId) {
            refs.push("currentModelId");
        }

        // agent 定义文件段（变更点 31：`agent_definition` 表退役，扫表改扫文件）。
        // 清单来自 repository 的逐文件解析（YAML 解码含 schema 校验），解析失败的
        // 文件降级 invalid 并在此跳过——脏文件不炸整个守卫（沿用 safeParseRecord 纪律）。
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
            const config = SavedModelParse.safeParseRecord(row.agent_config_json);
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
            const config = SavedModelParse.safeParseRecord(row.agent_config_json);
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

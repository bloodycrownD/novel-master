/**
 * `saved-model-settings-flatten-v1`：`llm_saved_model.settings_json` 从带版本号的嵌套文档
 * 一次性改写成扁平三字段（`contextWindowTokens` / `sampling` / `thinkingLevel`）。
 *
 * 迁移体直接对原始 JSON 做改写，不依赖设置模型类型定义。认得的存量形态有三种：
 * 嵌套文档（`internal` + `generation`）、带版本号的扁平文档（`schemaVersion: 1`）、
 * 已经是目标形态的扁平文档。已删除的 `tokenCounterMode` 旧键随重建丢弃；没发布过的
 * `generation.thinking.enabled` 形态折成 `thinkingLevel`。坏 JSON / 非对象原样跳过；
 * 改写前后序列化结果相同就不写库（幂等）。
 *
 * @module bootstrap/schema-migrations/saved-model-settings-flatten-v1
 */
import type { TdbcConnection } from "@/api/driver/tdbc.js";
import { LogFactory } from "@/api/common/log/log-factory.js";
import { TdbcTemplate } from "@/internal/infra/tdbc/logic/tdbc-template.js";
import { LlmSavedModelSql } from "@/internal/generated/sql/provider/llm_saved_model.mapper.generated.js";
import type { SchemaMigration } from "./schema-migration.js";

const log = LogFactory.create("bootstrap.migrations.saved-model-settings-flatten-v1");

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

export const SavedModelSettingsFlattenV1: SchemaMigration = {
    id: "saved-model-settings-flatten-v1",
    async up(tx: TdbcConnection): Promise<void> {
        const tdbcTemplate = new TdbcTemplate(tx);
        const rows = await tdbcTemplate.query<{ id: string; settings_json: string }>(LlmSavedModelSql.queryByParams, {});
        let rewrittenRows = 0;
        for (const row of rows) {
            let parsed: unknown;
            try {
                parsed = JSON.parse(String(row.settings_json));
            } catch {
                continue;
            }
            if (!isRecord(parsed)) {
                continue;
            }
            const internal = isRecord(parsed.internal) ? parsed.internal : parsed;
            const nested = internal !== parsed;
            let flat: Record<string, unknown> | null;
            if (!nested && parsed.schemaVersion === undefined && parsed.generation === undefined) {
                // 已是目标形态：只有残留旧键时才重写一遍。
                const { tokenCounterMode: _removed, ...rest } = parsed;
                flat = _removed === undefined ? null : rest;
            } else {
                const generation = nested && isRecord(parsed.generation) ? parsed.generation : parsed;
                const thinking = generation.thinking;
                flat = {
                    contextWindowTokens: internal.contextWindowTokens,
                    sampling: generation.sampling,
                    thinkingLevel: generation.thinkingLevel ?? (isRecord(thinking) && thinking.enabled === true ? "medium" : "off"),
                };
            }
            const settingsJson = flat == null ? null : JSON.stringify(flat);
            if (settingsJson == null || settingsJson === String(row.settings_json)) {
                continue;
            }
            await tdbcTemplate.execute(LlmSavedModelSql.updateByParams, { id: String(row.id), settingsJson });
            rewrittenRows += 1;
        }
        log.info(`saved-model-settings-flatten-v1 rewrote ${rewrittenRows} llm_saved_model row(s)`);
    },
};

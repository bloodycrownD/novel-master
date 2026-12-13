/**
 * SQLite `llm_saved_model` repository.
 *
 * @module domain/repo/provider/sqlite-saved-model.repository
 */

import type { TdbcConnection, Row } from "@/api/driver/tdbc.js";
import { SqlTemplateParser } from "@/internal/infra/sql-template/index.js";
import { TdbcTemplate } from "@/internal/infra/tdbc/logic/template-helper.js";
import { LlmSavedModelSql } from "@/internal/generated/sql/provider/llm_saved_model.mapper.generated.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import { assert } from "@/api/common/assert.js";
import { LogFactory } from "@/api/common/log/logger.js";
import { SavedModelSettingsJson } from "../../../model/provider/saved-model-settings-from-json.js";
import type { SavedModel } from "@/api/model/provider/saved-model.js";
import type { SavedModelRepository } from "../port/saved-model.port.js";

const log = LogFactory.create("provider.table-snapshot");

/** 行 → 实体转码：settings 解码失败经 `Result.err` 原样接力（坏行按仓储边界上报）。 */
function rowToSaved(row: Row): Result<SavedModel, AppError> {
    const settings = SavedModelSettingsJson.fromJson(JSON.parse(String(row.settings_json)) as unknown);
    if (!settings.ok) return Result.err(settings.error);
    return Result.ok({
        id: String(row.id),
        providerId: String(row.provider_id),
        vendorModelId: String(row.vendor_model_id),
        modelName: String(row.model_name),
        settings: settings.value,
        enabled: Number(row.enabled) !== 0,
        createdAtMs: Number(row.created_at_ms),
        updatedAtMs: Number(row.updated_at_ms),
    });
}

/** TDBC-backed saved model repository. */
export class SqliteSavedModelRepository implements SavedModelRepository {
    private readonly parser = new SqlTemplateParser();

    constructor(private readonly conn: TdbcConnection) {}

    async listByProvider(providerId: string): Promise<Result<SavedModel[], AppError>> {
        const rows = await TdbcTemplate.query(this.conn, this.parser, LlmSavedModelSql.listByProvider, { providerId });
        const out: SavedModel[] = [];
        for (const row of rows) {
            const saved = rowToSaved(row);
            if (!saved.ok) return Result.err(saved.error);
            out.push(saved.value);
        }
        return Result.ok(out);
    }

    async findById(id: string): Promise<Result<SavedModel | null, AppError>> {
        const rows = await TdbcTemplate.query(this.conn, this.parser, LlmSavedModelSql.findById, { id });
        if (rows.length === 0) return Result.ok(null);
        return rowToSaved(rows[0]!);
    }

    async insert(model: SavedModel): Promise<void> {
        await TdbcTemplate.execute(this.conn, this.parser, LlmSavedModelSql.insert, {
            id: model.id,
            providerId: model.providerId,
            vendorModelId: model.vendorModelId,
            modelName: model.modelName,
            settingsJson: JSON.stringify(SavedModelSettingsJson.toJson(model.settings)),
            enabled: model.enabled ? 1 : 0,
            createdAtMs: model.createdAtMs,
            updatedAtMs: model.updatedAtMs,
        });
    }

    // nm-style: keep-public — SavedModelRepository 端口方法（saved-model.port 声明）：DefaultProviderModelService 的 editSaved / setEnabled / updateSettings 经端口读-改-写回写，仓储单测直锁整行回写语义。
    /** ⚠️ 整行回写：调用方必须先读过实体再改（读-改-写），否则 enabled 会被打回默认值。 */
    async updateById(model: SavedModel): Promise<void> {
        await TdbcTemplate.execute(this.conn, this.parser, LlmSavedModelSql.updateById, {
            id: model.id,
            modelName: model.modelName,
            settingsJson: JSON.stringify(SavedModelSettingsJson.toJson(model.settings)),
            enabled: model.enabled ? 1 : 0,
            updatedAtMs: model.updatedAtMs,
        });
    }

    /** nm-style: keep-public — 实现 SavedModelRepository 端口，由 service 经接口注入调用。 */
    async deleteById(id: string): Promise<boolean> {
        const result = await TdbcTemplate.execute(this.conn, this.parser, LlmSavedModelSql.deleteById, { id });
        return result.changes > 0;
    }

    async deleteByProvider(providerId: string): Promise<void> {
        await TdbcTemplate.execute(this.conn, this.parser, LlmSavedModelSql.deleteByProvider, { providerId });
    }

    /** 整表读出全量行（数据库备份导出 dump 半边；自 provider-table-snapshot 逐字搬入）。 */
    async dumpBackupRows(): Promise<Row[]> {
        return TdbcTemplate.query(this.conn, this.parser, LlmSavedModelSql.dumpBackupRows, {});
    }

    /** 清空整表（`alias` 缺省清主库，给了清 ATTACH 副本的 `alias.table`）。 */
    async scrubBackupRows(alias?: string): Promise<void> {
        await TdbcTemplate.execute(this.conn, this.parser, LlmSavedModelSql.scrubBackupRows, { alias });
    }

    /** nm-style: keep-public — SavedModelRepository 备份原语：db-backup 备份仓储的快照写回，与另两表同构。 */
    async restoreBackupRows(rows: readonly Row[]): Promise<void> {
        if (rows.length === 0) return;
        // 列交集过滤：快照行的列可能与目标表实际列不对齐（跨版本备份——新端
        // dump 出 enabled 列、旧格式表没有），只 INSERT 两边都有的列；被丢弃
        // 的列打一条日志不静默，落值走目标表 DEFAULT。
        const tableColumns = new Set((await TdbcTemplate.query<{ name: string }>(this.conn, this.parser, LlmSavedModelSql.backupRestoreColumns, {})).map((r) => r.name));
        const columns = Object.keys(rows[0]!).filter((column) => {
            if (tableColumns.has(column)) return true;
            log.warn("restore 丢弃目标表不认识的列", { table: "llm_saved_model", column });
            return false;
        });
        const parsed = this.parser.parse(LlmSavedModelSql.backupRestoreRows, { columns });
        // 模板文本是生成物常量，解析失败只有生成物与运行时引擎不匹配才可达：编程错误走 assert 通道。
        assert(parsed.ok, "llm_saved_model.backupRestoreRows 模板解析失败（生成物损坏）");
        const parametersList = rows.map((row) => columns.map((column) => row[column] ?? null));
        await this.conn.batch(parsed.value.sql, parametersList);
    }
}

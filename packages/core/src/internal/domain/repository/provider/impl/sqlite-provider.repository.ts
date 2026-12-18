/**
 * SQLite `llm_provider` repository。
 *
 * @module domain/repo/provider/sqlite-provider.repository
 */

import type { Row } from "@/api/driver/tdbc.js";
import { LlmProviderSql } from "@/internal/generated/sql/provider/llm_provider.mapper.generated.js";
import type { LlmProtocolKind } from "@/api/model/llm/index.js";
import { Coerce } from "@/api/common/util/coerce.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { LogFactory } from "@/api/common/log/log-factory.js";
import type { LlmProvider } from "@/api/model/provider/provider.js";
import { BaseRepository } from "../../common/base.repository.js";
import type { ProviderPort } from "../port/provider.port.js";

const log = LogFactory.create("provider.table-snapshot");

/** 列 JSON 根必须是对象；根非法（非对象/解析失败）降级 {}，不抛错。 */
function parseJsonObject(json: string): Record<string, unknown> {
    return Coerce.record(json) ?? {};
}

/** 毒行（display_name 为空等违反写入侧不变量的行）转 `Result.err`，不冒异常。 */
function rowToProvider(row: Row): Result<LlmProvider, AppError> {
    const displayRaw = row.display_name;
    if (displayRaw == null || String(displayRaw).trim() === "") {
        return Result.err(new AppError("PROVIDER_INVALID_ARGUMENT", { detail: `服务商 display_name 不得为空（id=${String(row.id)}）`, providerId: String(row.id) }));
    }
    const headers: Record<string, string> = {};
    for (const [key, value] of Object.entries(parseJsonObject(String(row.headers_json ?? "{}")))) {
        if (typeof value === "string") headers[key] = value;
    }
    return Result.ok({
        id: String(row.id),
        builtinKey: row.builtin_key != null ? String(row.builtin_key) : null,
        protocol: String(row.protocol) as LlmProtocolKind,
        baseUrl: String(row.base_url),
        displayName: String(displayRaw),
        secretRef: row.secret_ref != null ? String(row.secret_ref) : null,
        headers,
        bodyParams: parseJsonObject(String(row.body_params_json ?? "{}")),
        isBuiltin: Number(row.is_builtin) === 1,
        createdAtMs: Number(row.created_at_ms),
        updatedAtMs: Number(row.updated_at_ms),
    });
}

/** TDBC-backed `llm_provider` repository. */
export class SqliteProviderRepository extends BaseRepository implements ProviderPort {
    async list(): Promise<Result<LlmProvider[], AppError>> {
        const rows = await this.tdbcTemplate.query(LlmProviderSql.list, {});
        const providers: LlmProvider[] = [];
        for (const row of rows) {
            const mapped = rowToProvider(row);
            if (!mapped.ok) return Result.err(mapped.error);
            providers.push(mapped.value);
        }
        return Result.ok(providers);
    }

    async findById(id: string): Promise<Result<LlmProvider | null, AppError>> {
        const rows = await this.tdbcTemplate.query(LlmProviderSql.findById, { id });
        if (rows.length === 0) return Result.ok(null);
        return rowToProvider(rows[0]!);
    }

    async insert(provider: LlmProvider): Promise<Result<void, AppError>> {
        await this.tdbcTemplate.execute(LlmProviderSql.insert, {
            id: provider.id,
            builtinKey: provider.builtinKey,
            protocol: provider.protocol,
            baseUrl: provider.baseUrl,
            displayName: provider.displayName,
            secretRef: provider.secretRef,
            headersJson: JSON.stringify(provider.headers),
            bodyParamsJson: JSON.stringify(provider.bodyParams),
            isBuiltin: provider.isBuiltin ? 1 : 0,
            createdAtMs: provider.createdAtMs,
            updatedAtMs: provider.updatedAtMs,
        });
        return Result.ok(undefined);
    }

    async update(provider: LlmProvider): Promise<Result<void, AppError>> {
        await this.tdbcTemplate.execute(LlmProviderSql.update, {
            id: provider.id,
            protocol: provider.protocol,
            baseUrl: provider.baseUrl,
            displayName: provider.displayName,
            secretRef: provider.secretRef,
            headersJson: JSON.stringify(provider.headers),
            bodyParamsJson: JSON.stringify(provider.bodyParams),
            updatedAtMs: provider.updatedAtMs,
        });
        return Result.ok(undefined);
    }

    async delete(id: string): Promise<Result<boolean, AppError>> {
        const result = await this.tdbcTemplate.execute(LlmProviderSql.delete, { id });
        return Result.ok(result.changes > 0);
    }

    /** 整表读出全量行（数据库备份导出 dump 半边）。 */
    async dumpBackupRows(): Promise<Result<Row[], AppError>> {
        const rows = await this.tdbcTemplate.query(LlmProviderSql.dumpBackupRows, {});
        return Result.ok(rows);
    }

    /** 清空整表（`alias` 缺省清主库，给了清 ATTACH 副本的 `alias.table`）。 */
    async scrubBackupRows(alias?: string): Promise<Result<void, AppError>> {
        await this.tdbcTemplate.execute(LlmProviderSql.scrubBackupRows, { alias });
        return Result.ok(undefined);
    }

    /** nm-style: keep-public — ProviderPort 备份原语：db-backup 备份仓储的快照写回，与另两表同构。 */
    async restoreBackupRows(rows: readonly Row[]): Promise<Result<void, AppError>> {
        if (rows.length !== 0) {
            // 列交集过滤：快照行的列可能与目标表实际列不对齐（跨版本备份——新端
            // dump 出 enabled 列、旧格式表没有），只 INSERT 两边都有的列；被丢弃
            // 的列打一条日志不静默，落值走目标表 DEFAULT。
            const tableColumns = new Set((await this.tdbcTemplate.query<{ name: string }>(LlmProviderSql.backupRestoreColumns, {})).map((r) => r.name));
            const columns = Object.keys(rows[0]!).filter((column) => {
                if (tableColumns.has(column)) return true;
                log.warn("restore 丢弃目标表不认识的列", { table: "llm_provider", column });
                return false;
            });
            const parametersList = rows.map((row) => columns.map((column) => row[column] ?? null));
            await this.tdbcTemplate.batch(LlmProviderSql.backupRestoreRows, { columns }, parametersList);
        }
        return Result.ok(undefined);
    }
}

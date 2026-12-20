/**
 * SQLite `mcp_server` repository。
 *
 * @module domain/repository/mcp/impl/mcp-server.repository
 */

import type { Row } from "@/api/driver/tdbc.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { LogFactory } from "@/api/common/log/log-factory.js";
import { Json } from "@/api/common/util/json.js";
import { McpServer } from "@/api/model/mcp/mcp-server.js";
import type { McpChanges, McpDeleteParams, McpQueryParams, McpServerSettings } from "@/api/model/mcp/mcp-server.js";
import { McpServerSql } from "@/internal/generated/sql/mcp-server/mcp_server.mapper.generated.js";
import { BaseRepository } from "../../common/base.repository.js";
import type { McpServerPort } from "../port/mcp-server.port.js";

const log = LogFactory.create("mcp.repository");

/** TDBC-backed `mcp_server` repository. */
export class McpServerRepository extends BaseRepository implements McpServerPort {
    async queryByParams(params: McpQueryParams): Promise<Result<McpServer[], AppError>> {
        if (params.ids?.length !== 0) {
            const rows = await this.tdbcTemplate.query(McpServerSql.queryByParams, {
                ids: params.ids,
                enabled: params.enabled === undefined ? undefined : Number(params.enabled),
            });
            const servers: McpServer[] = [];
            for (const row of rows) {
                const settings = Json.parseText(String(row.config_json));
                const tools = Json.parseText(String(row.tools_json));
                if (!settings.ok || !tools.ok) {
                    return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: `mcp_server ${String(row.id)} JSON 列损坏` }));
                }
                // 历史行可能存着已废弃的传输值，读行时统一按 http 处理（打开编辑再保存会写回 http）。
                servers.push(new McpServer(String(row.id), String(row.description), Number(row.enabled) !== 0, row.transport_type as "http", String(row.url), row.auth_type as "none" | "bearer" | "oauth", row.secret_ref == null ? null : String(row.secret_ref), settings.value as McpServerSettings, tools.value as McpServer["tools"], Number(row.created_at_ms), Number(row.updated_at_ms)));
            }
            return Result.ok(servers);
        }
        return Result.ok([]);
    }

    async queryById(id: string): Promise<Result<McpServer | null, AppError>> {
        const rows = await this.queryByParams({ ids: [id] });
        if (!rows.ok) {
            return Result.err(rows.error);
        }
        return Result.ok(rows.value[0] ?? null);
    }

    async insert(server: McpServer): Promise<Result<void, AppError>> {
        try {
            await this.tdbcTemplate.execute(McpServerSql.insert, {
                id: server.id,
                description: server.description,
                enabled: Number(server.enabled),
                transportType: server.transportType,
                url: server.url,
                authType: server.authType,
                secretRef: server.secretRef,
                configJson: JSON.stringify(server.settings),
                toolsJson: JSON.stringify(server.tools),
                createdAtMs: server.createdAtMs,
                updatedAtMs: server.updatedAtMs,
            });
        } catch (error) {
            if (!(error instanceof Error && /UNIQUE constraint failed/i.test(error.message))) {
                return Result.err(new AppError("INFRA_UNEXPECTED_ERROR", { detail: error instanceof Error ? error.message : String(error) }, { cause: error }));
            }
            return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: `MCP ID 已存在: ${server.id}` }));
        }
        return Result.ok(undefined);
    }

    async updateByParams(changes: McpChanges): Promise<Result<number, AppError>> {
        try {
            const result = await this.tdbcTemplate.execute(McpServerSql.updateByParams, {
                id: changes.id,
                description: changes.description,
                enabled: changes.enabled === undefined ? undefined : Number(changes.enabled),
                transportType: changes.transportType,
                url: changes.url,
                authType: changes.authType,
                secretRef: changes.secretRef ?? null,
                configJson: changes.settings === undefined ? undefined : JSON.stringify(changes.settings),
                toolsJson: changes.tools === undefined ? undefined : JSON.stringify(changes.tools),
                updatedAtMs: changes.updatedAtMs,
            });
            return Result.ok(result.changes);
        } catch (error) {
            return Result.err(new AppError("INFRA_UNEXPECTED_ERROR", { detail: error instanceof Error ? error.message : String(error) }, { cause: error }));
        }
    }

    async deleteByParams(params: McpDeleteParams): Promise<Result<number, AppError>> {
        const ids = params.ids?.length === 0 ? undefined : params.ids;
        if (params.id != null || ids != null) {
            const result = await this.tdbcTemplate.execute(McpServerSql.deleteByParams, { id: params.id, ids });
            return Result.ok(result.changes);
        }
        return params.ids != null ? Result.ok(0) : Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: "删除 MCP 服务器需要至少一个条件" }));
    }

    async dumpBackupRows(): Promise<Result<Row[], AppError>> {
        const rows = await this.tdbcTemplate.query(McpServerSql.dumpBackupRows, {});
        return Result.ok(rows);
    }

    async scrubBackupRows(alias?: string): Promise<Result<void, AppError>> {
        await this.tdbcTemplate.execute(McpServerSql.scrubBackupRows, { alias });
        return Result.ok(undefined);
    }

    async restoreBackupRows(rows: readonly Row[]): Promise<Result<void, AppError>> {
        if (rows.length !== 0) {
            const tableColumns = new Set((await this.tdbcTemplate.query<{ name: string }>(McpServerSql.backupRestoreColumns, {})).map((r) => r.name));
            const columns = Object.keys(rows[0]!).filter((column) => {
                if (!tableColumns.has(column)) {
                    log.warn("restore 丢弃目标表不认识的列", { table: "mcp_server", column });
                    return false;
                }
                return true;
            });
            const parametersList = rows.map((row) => columns.map((column) => row[column] ?? null));
            await this.tdbcTemplate.batch(McpServerSql.backupRestoreRows, { columns }, parametersList);
        }
        return Result.ok(undefined);
    }
}

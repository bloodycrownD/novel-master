/**
 * `mcp_server` 表的读写。
 *
 * @module domain/repository/mcp/port/mcp-server.port
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import type { Row } from "@/api/driver/tdbc.js";
import type { McpChanges, McpDeleteParams, McpQueryParams, McpServer } from "@/api/model/mcp/mcp-server.js";

export interface McpServerPort {
    /** 按条件列行，按 created_at_ms 排序；条件都可省略。 */
    queryByParams(params: McpQueryParams): Promise<Result<McpServer[], AppError>>;

    /** 条件同 queryByParams，取排在第一的行；没有返回 null。 */
    queryById(params: McpQueryParams): Promise<Result<McpServer | null, AppError>>;

    insert(server: McpServer): Promise<Result<void, AppError>>;

    /** 只写改动对象里传了值的列；authType 与 secretRef 一起写；返回改到的行数。 */
    updateByParams(changes: McpChanges): Promise<Result<number, AppError>>;

    /** 按条件删除；返回删掉的行数。 */
    deleteByParams(params: McpDeleteParams): Promise<Result<number, AppError>>;

    /** 整表读出全量行（备份导出）。 */
    dumpBackupRows(): Promise<Result<Row[], AppError>>;

    /** 清空整表（`alias` 缺省清主库，给了清 ATTACH 副本的 `alias.table`）。 */
    scrubBackupRows(alias?: string): Promise<Result<void, AppError>>;

    /** 快照行写回（列交集过滤后批量插入）。 */
    restoreBackupRows(rows: readonly Row[]): Promise<Result<void, AppError>>;
}

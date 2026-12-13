/**
 * SQLite `sksp_secrets` repository（数据库备份链的整表读 / 清空 / 快照写回）。
 *
 * 逐 ref 的密文读写住驱动底座 `BaseSqliteSecretStore`（api/driver/driver-kit/sksp），
 * 本仓储只承接数据库备份对这张表的整表操作——dump / scrub / restore 与 llm_provider、
 * llm_saved_model 的备份原语同构（自 provider-table-snapshot 逐字搬入，`${table}` 换成
 * 本表字面量）。
 *
 * @module domain/repo/sksp/sqlite-sksp-secrets.repository
 */

import type { TdbcConnection, Row } from "@/api/driver/tdbc.js";
import { SqlTemplateParser } from "@/internal/infra/sql-template/index.js";
import { TdbcTemplate } from "@/internal/infra/tdbc/logic/template-helper.js";
import { SkspSql } from "@/internal/generated/sql/sksp/sksp.mapper.generated.js";
import { assert } from "@/api/common/assert.js";
import { LogFactory } from "@/api/common/log/logger.js";
import type { SkspSecretsRepository } from "../port/sksp-secrets.port.js";

const log = LogFactory.create("provider.table-snapshot");

/** TDBC-backed `sksp_secrets` repository. */
export class SqliteSkspSecretsRepository implements SkspSecretsRepository {
    private readonly parser = new SqlTemplateParser();

    constructor(private readonly conn: TdbcConnection) {}

    async dumpBackupRows(): Promise<Row[]> {
        return TdbcTemplate.query(this.conn, this.parser, SkspSql.dumpBackupRows, {});
    }

    async scrubBackupRows(alias?: string): Promise<void> {
        await TdbcTemplate.execute(this.conn, this.parser, SkspSql.scrubBackupRows, { alias });
    }

    // nm-style: keep-public — SkspSecretsRepository 端口方法：db-backup 备份仓储的快照写回原语，与另两表同构。
    async restoreBackupRows(rows: readonly Row[]): Promise<void> {
        if (rows.length === 0) return;
        // 列交集过滤：快照行的列可能与目标表实际列不对齐（跨版本备份——新端
        // dump 出的列、旧格式表没有），只 INSERT 两边都有的列；被丢弃
        // 的列打一条日志不静默，落值走目标表 DEFAULT。
        const tableColumns = new Set((await TdbcTemplate.query<{ name: string }>(this.conn, this.parser, SkspSql.backupRestoreColumns, {})).map((r) => r.name));
        const columns = Object.keys(rows[0]!).filter((column) => {
            if (tableColumns.has(column)) return true;
            log.warn("restore 丢弃目标表不认识的列", { table: "sksp_secrets", column });
            return false;
        });
        const parsed = this.parser.parse(SkspSql.backupRestoreRows, { columns });
        // 模板文本是生成物常量，解析失败只有生成物与运行时引擎不匹配才可达：编程错误走 assert 通道。
        assert(parsed.ok, "sksp.backupRestoreRows 模板解析失败（生成物损坏）");
        const parametersList = rows.map((row) => columns.map((column) => row[column] ?? null));
        await this.conn.batch(parsed.value.sql, parametersList);
    }
}

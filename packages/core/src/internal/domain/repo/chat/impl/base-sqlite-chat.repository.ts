/**
 * SQLite chat 仓储的公共按 id 读 / 写 / 删骨架。
 *
 * 三张 `chat_*` 表的 `findById` / `insert` / `delete` 语义逐字相同，只有语句键
 * 与行/参数映射不同。子类通过构造参数传入 mapper 生成物里的语句键（语句文本
 * 在 resources/sql/mapper/chat-*.mapper.xml），公共方法只在这里定义一份
 * （`check-methods` 的同名跨类歧义也因此消失）。
 *
 * @module domain/repo/chat/base-sqlite-chat-repository
 */

import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";
import { SqlTemplateParser } from "@/internal/infra/sql-template/index.js";
import { TdbcTemplate } from "@/internal/infra/tdbc/logic/template-helper.js";
import type { Row } from "@/internal/infra/tdbc/types.js";

/** 子类差异部分：三条 mapper 生成物语句键与两组行/参数映射。 */
type SqliteChatRepositoryOptions<TEntity> = {
    findByIdSql: string;
    insertSql: string;
    deleteSql: string;
    entityFromRow: (row: Row) => TEntity;
    insertParams: (entity: TEntity) => readonly unknown[];
};

/** `chat_*` 表共用的按 id 读 / 写 / 删。 */
export abstract class BaseSqliteChatRepository<TEntity> {
    protected readonly parser = new SqlTemplateParser();
    private readonly findByIdSql: string;
    private readonly insertSql: string;
    private readonly deleteSql: string;
    private readonly entityFromRow: (row: Row) => TEntity;
    private readonly insertParams: (entity: TEntity) => readonly unknown[];

    constructor(protected readonly conn: TdbcConnection, options: SqliteChatRepositoryOptions<TEntity>) {
        this.findByIdSql = options.findByIdSql;
        this.insertSql = options.insertSql;
        this.deleteSql = options.deleteSql;
        this.entityFromRow = options.entityFromRow;
        this.insertParams = options.insertParams;
    }

    async findById(id: string): Promise<TEntity | null> {
        const rows = await TdbcTemplate.query(this.conn, this.parser, this.findByIdSql, { id });
        return rows.length === 0 ? null : this.entityFromRow(rows[0]!);
    }

    async insert(entity: TEntity): Promise<void> {
        await this.conn.execute(this.insertSql, this.insertParams(entity));
    }

    async delete(id: string): Promise<boolean> {
        const result = await TdbcTemplate.execute(this.conn, this.parser, this.deleteSql, { id });
        return result.changes > 0;
    }
}

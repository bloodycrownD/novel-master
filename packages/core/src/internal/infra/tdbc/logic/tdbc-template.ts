/**
 * Bridge from SqlTemplateParser output to TDBC connections.
 *
 * @module infra/tdbc/logic/tdbc-template
 */

import type { RegistryAccessor } from "@/api/common/registry/registry.port.js";
import { SqlTemplateParser } from "../../sql-template/index.js";
import type { TdbcConnection, ExecuteResult, Row, BatchResult } from "@/api/driver/tdbc.js";

/**
 * 多值 INSERT 每块的绑定变量数上限（≤ 老版 SQLITE_MAX_VARIABLE_NUMBER=999，留余量）。
 */
const MULTI_VALUES_MAX_VARS = 900;

/**
 * 绑定一条连接的模板执行对象：解析 SQL 模板并直连该连接执行/查询。
 */
export class TdbcTemplate {
    constructor(readonly conn: TdbcConnection, private readonly parser: SqlTemplateParser = new SqlTemplateParser()) {}

    /**
     * Parses a template and runs {@link TdbcConnection.execute}.
     */
    async execute(sql: string, params: Record<string, unknown>): Promise<ExecuteResult> {
        const parsed = this.parser.parse(sql, params);
        // nm-throw: keep — tdbc 驱动层 reject 契约（TdbcConnection 的失败通道就是 reject：
        // CONNECTION_CLOSED / NESTED_TRANSACTION，connection.port.ts:10-11/:37），模板解析
        // 失败沿同一 reject 通道上行，仓储调用点的错误语义不变；本文件在 throw-audit 白名单
        // tdbc-driver 类内（见 tools/nm-style/src/rules/throw-audit.ts 的目录白名单表）。
        if (!parsed.ok) {
            throw parsed.error;
        }
        return this.conn.execute(parsed.value.sql, parsed.value.parameters);
    }

    /**
     * Parses a template and runs {@link TdbcConnection.query}.
     */
    async query<T extends Row = Row>(sql: string, params: Record<string, unknown>): Promise<T[]> {
        const parsed = this.parser.parse(sql, params);
        // nm-throw: keep — tdbc 驱动层 reject 契约（TdbcConnection 的失败通道就是 reject：
        // CONNECTION_CLOSED / NESTED_TRANSACTION，connection.port.ts:10-11/:37），模板解析
        // 失败沿同一 reject 通道上行，仓储调用点的错误语义不变；本文件在 throw-audit 白名单
        // tdbc-driver 类内（见 tools/nm-style/src/rules/throw-audit.ts 的目录白名单表）。
        if (!parsed.ok) {
            throw parsed.error;
        }
        return this.conn.query<T>(parsed.value.sql, parsed.value.parameters);
    }

    /**
     * 分块多值 INSERT：模板语句内 `<foreach collection="rows">` 按行组展开 `(?,?,…)`，
     * 这里按 {@link MULTI_VALUES_MAX_VARS} 绑定变量上限切块、扁平化参数并下发。
     *
     * 分批与绑参都由模板层负责：块大小从模板的每行占位符数推导（调用方不写自己的
     * 分块循环），块内参数按行扁平化后与 foreach 渲染出的占位符序一一对应；逐行
     * `conn.batch` 在驱动层是逐行 JSI 往返（better-sqlite3 / op-sqlite 均如此），
     * 千行级搬运场景下往返开销远超 SQLite 执行本身，故用单条多值 INSERT。
     * 块内失败抛错，由外层事务整体回滚（调用方均在事务内）。
     */
    async insertMultiValues(sql: string, rows: ReadonlyArray<readonly unknown[]>): Promise<void> {
        if (rows.length === 0) {
            return;
        }
        const paramsPerRow = rows[0]!.length;
        const chunkSize = Math.max(1, Math.floor(MULTI_VALUES_MAX_VARS / paramsPerRow));
        for (let offset = 0; offset < rows.length; offset += chunkSize) {
            const chunk = rows.slice(offset, offset + chunkSize);
            const parameters: unknown[] = [];
            for (const row of chunk) {
                parameters.push(...row);
            }
            const parsed = this.parser.parse(sql, { rows: chunk });
            // nm-throw: keep — 与 execute/query 同一 reject 通道（模板解析失败上行触发回滚）。
            if (!parsed.ok) {
                throw parsed.error;
            }
            await this.conn.execute(parsed.value.sql, parameters);
        }
    }

    /** 同一条语句（先按模板渲染）配多组参数，在一个事务里逐组执行；任一组失败时驱动回滚整批。
     *
     * nm-throw: keep — 与 execute/query 同一 reject 通道（驱动层失败上行触发回滚）。
     */
    batch(sql: string, params: Record<string, unknown>, parametersList: ReadonlyArray<readonly unknown[]>): Promise<BatchResult> {
        const parsed = this.parser.parse(sql, params);
        if (!parsed.ok) {
            throw parsed.error;
        }
        return this.conn.batch(parsed.value.sql, parametersList);
    }

}

/** 登记行体：tdbcTemplate 行按 conn 条目造全局模板；fromConnection 标记让事务范围容器造绑事务连接的实例。 */
export const tdbcTemplateRow: (<TSet extends { readonly conn: TdbcConnection }>(get: RegistryAccessor<TSet>) => TdbcTemplate) & { readonly fromConnection: (conn: TdbcConnection) => TdbcTemplate } = Object.assign(
    <TSet extends { readonly conn: TdbcConnection }>(get: RegistryAccessor<TSet>): TdbcTemplate => new TdbcTemplate(get("conn")),
    { fromConnection: (conn: TdbcConnection): TdbcTemplate => new TdbcTemplate(conn) },
);

/**
 * SQLite workplace repository.
 *
 * 规则键 = 树内绝对路径（dir_path / path，变更点 35）；范围语句的上界由本仓储按
 * §3.1 后继公式（`Path.subtreeRangeEnd`）内部计算，调用方只传前缀。入参为规范化
 * 绝对路径（服务边界已 `Path.normalize`，本层不再二次规范化）。
 *
 * @module domain/repo/workplace/sqlite-workplace.repository
 */

import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";
import { SqlTemplateParser } from "@/internal/infra/sql-template/index.js";
import { TdbcTemplate } from "@/internal/infra/tdbc/logic/template-helper.js";
import type { Row } from "@/internal/infra/tdbc/types.js";
import { Path } from "@/api/common/path.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import type { FillPolicy, InclusionMode, SortField, SortOrder, WorkplaceDirRule, WorkplaceFileRule } from "@/api/model/workplace/workplace-types.js";
import type { WorkplaceRepository } from "../port/workplace.port.js";
import { WorkplaceDirRuleSql } from "@/internal/generated/sql/workplace/workplace_dir_rule.mapper.generated.js";
import { WorkplaceFileRuleSql } from "@/internal/generated/sql/workplace/workplace_file_rule.mapper.generated.js";

function rowToDirRule(row: Row): WorkplaceDirRule {
    return {
        dirPath: String(row.dir_path),
        ruleEnabled: Number(row.rule_enabled) !== 0,
        sortField: String(row.sort_field) as SortField,
        sortOrder: String(row.sort_order) as SortOrder,
        headCount: Number(row.head_count),
        tailCount: Number(row.tail_count),
        fillPolicy: String(row.fill_policy) as FillPolicy,
    };
}

function rowToFileRule(row: Row): WorkplaceFileRule {
    return {
        path: String(row.path),
        inclusionMode: String(row.inclusion_mode) as InclusionMode,
    };
}

/**
 * TDBC-backed workplace configuration repository.
 */
export class SqliteWorkplaceRepository implements WorkplaceRepository {
    private readonly parser = new SqlTemplateParser();

    constructor(private readonly conn: TdbcConnection) {}

    /** nm-style: keep-public — 实现 WorkplaceRepository.upsertDirRule 端口方法；内联会把 upsert SQL 搬进调用层。 */
    async upsertDirRule(rule: WorkplaceDirRule): Promise<Result<void, AppError>> {
        await TdbcTemplate.execute(this.conn, this.parser, WorkplaceDirRuleSql.upsertDirRule, {
            dirPath: rule.dirPath,
            ruleEnabled: rule.ruleEnabled ? 1 : 0,
            sortField: rule.sortField,
            sortOrder: rule.sortOrder,
            headCount: rule.headCount,
            tailCount: rule.tailCount,
            fillPolicy: rule.fillPolicy,
        });
        return Result.ok(undefined);
    }

    /** nm-style: keep-public — 实现 WorkplaceRepository.upsertFileRule 端口方法；内联会把 upsert SQL 搬进调用层。 */
    async upsertFileRule(rule: WorkplaceFileRule): Promise<Result<void, AppError>> {
        await TdbcTemplate.execute(this.conn, this.parser, WorkplaceFileRuleSql.upsertFileRule, {
            path: rule.path,
            inclusionMode: rule.inclusionMode,
        });
        return Result.ok(undefined);
    }

    /** nm-style: keep-public — 实现 WorkplaceRepository.batchUpsertDirRules 端口方法；内联会把批量 upsert SQL 搬进调用层。 */
    async batchUpsertDirRules(rules: readonly WorkplaceDirRule[]): Promise<Result<void, AppError>> {
        // 空数组直接返回：copyRules 在源前缀无目录规则时不用特殊判断，
        // 也避免驱动对空 parametersList 的行为分歧。
        if (rules.length === 0) {
            return Result.ok(undefined);
        }
        // 位置占位符 SQL（和本 worktree 其它 batch 实现一致），一次 conn.batch 提交全部行。
        // 注意：列清单与单条 upsertDirRule 共用 mapper 的 insertColumns 片段，ON CONFLICT 子句两处同步。
        const paramsList: unknown[][] = rules.map((rule) => [rule.dirPath, rule.ruleEnabled ? 1 : 0, rule.sortField, rule.sortOrder, rule.headCount, rule.tailCount, rule.fillPolicy]);
        await this.conn.batch(WorkplaceDirRuleSql.batchUpsertDirRules, paramsList);
        return Result.ok(undefined);
    }

    /** nm-style: keep-public — 实现 WorkplaceRepository.batchUpsertFileRules 端口方法；内联会把批量 upsert SQL 搬进调用层。 */
    async batchUpsertFileRules(rules: readonly WorkplaceFileRule[]): Promise<Result<void, AppError>> {
        if (rules.length === 0) {
            return Result.ok(undefined);
        }
        // SQL 与单条 upsertFileRule 共用 mapper 的 insertColumns 片段。
        const paramsList: unknown[][] = rules.map((rule) => [rule.path, rule.inclusionMode]);
        await this.conn.batch(WorkplaceFileRuleSql.batchUpsertFileRules, paramsList);
        return Result.ok(undefined);
    }

    async listDirRulesUnderPrefix(rootPath: string): Promise<WorkplaceDirRule[]> {
        const rows = await TdbcTemplate.query(this.conn, this.parser, WorkplaceDirRuleSql.listDirRulesUnderPrefix, { rootPath, rangeEnd: Path.subtreeRangeEnd(rootPath) });
        return rows.map(rowToDirRule);
    }

    async listFileRulesUnderPrefix(rootPath: string): Promise<WorkplaceFileRule[]> {
        const rows = await TdbcTemplate.query(this.conn, this.parser, WorkplaceFileRuleSql.listFileRulesUnderPrefix, { rootPath, rangeEnd: Path.subtreeRangeEnd(rootPath) });
        return rows.map(rowToFileRule);
    }

    async findDirRule(dirPath: string): Promise<Result<WorkplaceDirRule | null, AppError>> {
        const rows = await TdbcTemplate.query(this.conn, this.parser, WorkplaceDirRuleSql.findDirRule, { dirPath });
        if (rows.length === 0) {
            return Result.ok(null);
        }
        return Result.ok(rowToDirRule(rows[0]!));
    }

    /** nm-style: keep-public — 实现 WorkplaceRepository.findFileRule 端口方法；生产零调用，但端口契约仍在且端口文件不在本轮范围，测试经端口直接覆盖。 */
    async findFileRule(path: string): Promise<Result<WorkplaceFileRule | null, AppError>> {
        const rows = await TdbcTemplate.query(this.conn, this.parser, WorkplaceFileRuleSql.findFileRule, { path });
        if (rows.length === 0) {
            return Result.ok(null);
        }
        return Result.ok(rowToFileRule(rows[0]!));
    }

    async copyRules(fromPrefix: string, toPrefix: string): Promise<Result<void, AppError>> {
        // 先清空目标子树（覆盖目标原有、但不在源子树的规则），语义保持不变。
        const cleared = await this.deleteRulesUnderPrefix(toPrefix);
        if (!cleared.ok) return Result.err(cleared.error);
        const dirs = await this.listDirRulesUnderPrefix(fromPrefix);
        const files = await this.listFileRulesUnderPrefix(fromPrefix);
        // 收集两组规则后各调一次 batch，把「规则数 × 1」条 INSERT 压成每表 1 条 batch INSERT。
        // 映射 = 前缀改写（同构目录两侧行路径形状一致：{fromPrefix}/x → {toPrefix}/x）。
        const mappedDirs: WorkplaceDirRule[] = dirs.map((d) => ({ ...d, dirPath: `${toPrefix}${d.dirPath.slice(fromPrefix.length)}` }));
        const mappedFiles: WorkplaceFileRule[] = files.map((f) => ({ ...f, path: `${toPrefix}${f.path.slice(fromPrefix.length)}` }));
        const dirUpsert = await this.batchUpsertDirRules(mappedDirs);
        if (!dirUpsert.ok) return Result.err(dirUpsert.error);
        return this.batchUpsertFileRules(mappedFiles);
    }

    /**
   * 两条 DELETE 直接跑在构造时传入的连接上，不自开事务：外层调用方（如
   * RevisionAwareVfsService.delete 的规则清理）用 tx 构造本 repo 实例即可落进
   * 外层事务（zip 导入段的同款先例）。TDBC 事务不可嵌套，本方法绝不 conn.transaction。
   */
    async deleteRulesUnderPrefix(prefix: string): Promise<Result<void, AppError>> {
        const rangeEnd = Path.subtreeRangeEnd(prefix);
        await TdbcTemplate.execute(this.conn, this.parser, WorkplaceDirRuleSql.deleteRulesUnderPrefix, { rootPath: prefix, rangeEnd });
        await TdbcTemplate.execute(this.conn, this.parser, WorkplaceFileRuleSql.deleteRulesUnderPrefix, { rootPath: prefix, rangeEnd });
        return Result.ok(undefined);
    }

    /** nm-style: keep-public — WorkplaceRepository 端口方法（workplace.port.ts:57）；workplace.manager 单点经端口调用，内联会把双表事务 UPDATE 搬进调用层。 */
    async renameRulesUnderPrefix(oldPrefix: string, newPrefix: string): Promise<Result<void, AppError>> {
        // 两条 UPDATE 放进同一事务，避免 dir_rule 成功而 file_rule 失败时留下半套状态。
        // 注意：TDBC 事务不可嵌套——调用方若已身处事务需复用外层 tx，不可经本方法。
        await this.conn.transaction(async (tx) => {
            const rangeEnd = Path.subtreeRangeEnd(oldPrefix);
            await TdbcTemplate.execute(tx, this.parser, WorkplaceDirRuleSql.renameRulesUnderPrefix, { oldBase: oldPrefix, newBase: newPrefix, rangeEnd });
            await TdbcTemplate.execute(tx, this.parser, WorkplaceFileRuleSql.renameRulesUnderPrefix, { oldBase: oldPrefix, newBase: newPrefix, rangeEnd });
        });
        return Result.ok(undefined);
    }
}

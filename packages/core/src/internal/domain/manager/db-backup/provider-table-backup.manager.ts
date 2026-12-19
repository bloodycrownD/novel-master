/**
 * 服务商三表备份快照的读写编排管理器：dump / scrub / ATTACH 副本清空 / 单事务 restore
 * 的跨表编排（自 repo/db-backup 归位——它自己没有一条表级 SQL，做的是 provider /
 * model / secret 三个仓储备份原语的组合，「仓储的组合」按四层归管理器；表级 SQL
 * 随「写进各表所属仓储」分到 provider / model / secret 的 impl，本类只留顺序、
 * 事务与 ATTACH/DETACH 两条连接级语句）。
 *
 * 连接是调用时才知道的值（导出链 deps 注入的活动连接、导入链的 live / restore 短
 * 连接），各公开方法首参收；三表仓储经 Transactional.scoped(conn) 的范围容器按行名现取
 * （scope.get("providerRepository") 等），单事务经 TdbcTransaction.runForResult 在同一条
 * 连接上开；快照的服务级校验（显示名非空、协议枚举、模型命中服务商主键）住导入管理器，
 * restore 的前置门在事务外。restore 与 scrubInDatabase 动 secret 表前先幂等建一遍表，
 * 旧版本导出的备份库（只有 sksp_secrets）也能恢复与清空。
 *
 * @module domain/manager/db-backup/provider-table-backup.manager
 */

import type { TdbcConnection } from "@/api/driver/tdbc.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import type { ProviderTableSnapshot } from "@/api/model/backup/provider-tables.js";
import { SECRET_SCHEMA_STATEMENTS } from "@/internal/generated/schema/schema.generated.js";
import { TdbcTemplate } from "@/internal/infra/tdbc/logic/tdbc-template.js";
import { TdbcTransaction } from "@/internal/infra/tdbc/logic/transaction-helper.js";
import { ProviderBackupSql } from "@/internal/generated/sql/provider/provider_backup.mapper.generated.js";
import { Transactional } from "@/internal/infra/tdbc/transactional.js";

/** TDBC-backed provider-table backup orchestration manager. */
export class ProviderTableBackupManager {
    // nm-style: keep-public — 服务商三表快照导出原语：maintenance/db-backup 经登记行 providerTableBackupManager 调用，事务/连接参数由调用方上传。
    async dump(conn: TdbcConnection): Promise<Result<ProviderTableSnapshot, AppError>> {
        const scope = Transactional.scoped(conn);
        const secretRows = await scope.get("secretRepository").dumpBackupRows();
        if (!secretRows.ok) {
            return Result.err(secretRows.error);
        }
        const providerRows = await scope.get("providerRepository").dumpBackupRows();
        if (!providerRows.ok) {
            return Result.err(providerRows.error);
        }
        const savedModelRows = await scope.get("modelRepository").dumpBackupRows();
        if (!savedModelRows.ok) {
            return Result.err(savedModelRows.error);
        }
        const mcpServerRows = await scope.get("mcpServerRepository").dumpBackupRows();
        if (!mcpServerRows.ok) {
            return Result.err(mcpServerRows.error);
        }
        return Result.ok({ secret: secretRows.value, llm_provider: providerRows.value, llm_saved_model: savedModelRows.value, mcp_server: mcpServerRows.value });
    }

    // nm-style: keep-public — 主库三表清空的 fixture 接缝（自 provider-table-snapshot 同名成员随迁）：生产清空走 scrubInDatabase（ATTACH 副本路径）与 restore（事务内 scrubAll），主库裸清空仅测试 setup 消费；生产没有等价入口，测试经它隔离表状态。
    async scrub(conn: TdbcConnection): Promise<Result<void, AppError>> {
        return await this.scrubAll(conn);
    }

    // nm-style: keep-public — ATTACH 副本清空原语：导入替换事务经登记行调用，连接是调用时才知道的值。
    async scrubInDatabase(conn: TdbcConnection, attachPath: string, alias: string): Promise<Result<void, AppError>> {
        const tdbcTemplate = new TdbcTemplate(conn);
        await tdbcTemplate.execute(ProviderBackupSql.attachDatabase, { attachPath, alias });
        try {
            // 旧版本导出的副本没有 secret 表：动 secret 之前先幂等建表（旧表 sksp_secrets 留着，等下次启动升级处理）。
            for (const statement of SECRET_SCHEMA_STATEMENTS) {
                await conn.execute(statement);
            }
            return await this.scrubAll(conn, alias);
        } finally {
            await tdbcTemplate.execute(ProviderBackupSql.detachDatabase, { alias });
        }
    }

    // nm-style: keep-public — 整库备份的恢复原语：导入链经登记行调用，连接是调用时才知道的值。
    async restore(conn: TdbcConnection, snapshot: ProviderTableSnapshot): Promise<Result<void, AppError>> {
        return TdbcTransaction.runForResult(conn, async (tx) => {
            // 旧版本导出的备份库没有 secret 表：动 secret 之前先幂等建表（旧表 sksp_secrets 留着，等下次启动升级处理）。
            for (const statement of SECRET_SCHEMA_STATEMENTS) {
                await tx.execute(statement);
            }
            // 先子后父清空（savedModel / mcpServer → provider → secret，scrubAll 同序），再按先父后子写回。
            const scope = Transactional.scoped(tx);
            TdbcTransaction.unwrapOrRollback(await scope.get("modelRepository").scrubBackupRows());
            TdbcTransaction.unwrapOrRollback(await scope.get("mcpServerRepository").scrubBackupRows());
            TdbcTransaction.unwrapOrRollback(await scope.get("providerRepository").scrubBackupRows());
            TdbcTransaction.unwrapOrRollback(await scope.get("secretRepository").scrubBackupRows());
            TdbcTransaction.unwrapOrRollback(await scope.get("providerRepository").restoreBackupRows(snapshot.llm_provider));
            TdbcTransaction.unwrapOrRollback(await scope.get("modelRepository").restoreBackupRows(snapshot.llm_saved_model));
            TdbcTransaction.unwrapOrRollback(await scope.get("mcpServerRepository").restoreBackupRows(snapshot.mcp_server));
            TdbcTransaction.unwrapOrRollback(await scope.get("secretRepository").restoreBackupRows(snapshot.secret));
        });
    }

    /** 按先子后父的顺序清空连接（或 ATTACH 前缀）下的三张表与 mcp_server，避免 FK 约束。 */
    private async scrubAll(conn: TdbcConnection, alias?: string): Promise<Result<void, AppError>> {
        const scope = Transactional.scoped(conn);
        const savedModelsCleared = await scope.get("modelRepository").scrubBackupRows(alias);
        if (!savedModelsCleared.ok) {
            return Result.err(savedModelsCleared.error);
        }
        const mcpServersCleared = await scope.get("mcpServerRepository").scrubBackupRows(alias);
        if (!mcpServersCleared.ok) {
            return Result.err(mcpServersCleared.error);
        }
        const providersCleared = await scope.get("providerRepository").scrubBackupRows(alias);
        if (!providersCleared.ok) {
            return Result.err(providersCleared.error);
        }
        const secretCleared = await scope.get("secretRepository").scrubBackupRows(alias);
        if (!secretCleared.ok) {
            return Result.err(secretCleared.error);
        }
        return Result.ok(undefined);
    }
}

/**
 * 服务商三表备份快照的读写编排管理器：dump / scrub / ATTACH 副本清空 / 单事务 restore
 * 的跨表编排（自 repo/db-backup 归位——它自己没有一条表级 SQL，做的是 provider /
 * saved-model / sksp 三个仓储备份原语的组合，「仓储的组合」按四层归管理器；表级 SQL
 * 随「写进各表所属仓储」分到 provider / saved-model / sksp 的 impl，本类只留顺序、
 * 事务与 ATTACH/DETACH 两条连接级语句）。
 *
 * 连接是调用时才知道的值（导出链 deps 注入的活动连接、导入链的 live / restore 短
 * 连接），各公开方法首参收；三表仓储经仓储管理器的按连接取件口（repos.scoped(conn)）
 * 现取，单事务经 runInTransaction 在同一条连接上开；快照的服务级校验（显示名非空、
 * 协议枚举、模型命中服务商主键）住导入管理器，restore 的前置门在事务外。
 *
 * @module domain/manager/db-backup/provider-table-backup.manager
 */

import type { TdbcConnection } from "@/api/driver/tdbc.js";
import type { ProviderTableSnapshot } from "@/api/model/backup/provider-tables.js";
import { SqlTemplateParser } from "@/internal/infra/sql-template/index.js";
import { TdbcTemplate } from "@/internal/infra/tdbc/logic/template-helper.js";
import { ProviderBackupSql } from "@/internal/generated/sql/provider/provider_backup.mapper.generated.js";
import { SqliteProviderRepository } from "@/internal/domain/repository/provider/impl/sqlite-provider.repository.js";
import { SqliteSavedModelRepository } from "@/internal/domain/repository/provider/impl/sqlite-saved-model.repository.js";
import { SqliteSkspSecretsRepository } from "@/internal/domain/repository/sksp/impl/sqlite-sksp-secrets.repository.js";
import { Transactional } from "@/internal/infra/tdbc/transactional.js";

/** TDBC-backed provider-table backup orchestration manager. */
export class ProviderTableBackupManager {
    private readonly parser = new SqlTemplateParser();

    // nm-style: keep-public — 服务商三表快照导出原语：maintenance/db-backup 经登记行 providerTableBackupManager 调用，事务/连接参数由调用方上传。
    async dump(conn: TdbcConnection): Promise<ProviderTableSnapshot> {
        const repos = Transactional.scoped(conn);
        const sksp = repos.get(SqliteSkspSecretsRepository);
        const provider = repos.get(SqliteProviderRepository);
        const savedModel = repos.get(SqliteSavedModelRepository);
        return {
            sksp_secrets: await sksp.dumpBackupRows(),
            llm_provider: await provider.dumpBackupRows(),
            llm_saved_model: await savedModel.dumpBackupRows(),
        };
    }

    // nm-style: keep-public — 主库三表清空的 fixture 接缝（自 provider-table-snapshot 同名成员随迁）：生产清空走 scrubInDatabase（ATTACH 副本路径）与 restore（事务内 scrubAll），主库裸清空仅测试 setup 消费；生产没有等价入口，测试经它隔离表状态。
    async scrub(conn: TdbcConnection): Promise<void> {
        await this.scrubAll(conn);
    }

    // nm-style: keep-public — ATTACH 副本清空原语：导入替换事务经登记行调用，连接是调用时才知道的值。
    async scrubInDatabase(conn: TdbcConnection, attachPath: string, alias: string): Promise<void> {
        await TdbcTemplate.execute(conn, this.parser, ProviderBackupSql.attachDatabase, { attachPath, alias });
        try {
            await this.scrubAll(conn, alias);
        } finally {
            await TdbcTemplate.execute(conn, this.parser, ProviderBackupSql.detachDatabase, { alias });
        }
    }

    async restore(conn: TdbcConnection, snapshot: ProviderTableSnapshot): Promise<void> {
        await Transactional.scoped(conn).runInTransaction(async (tx) => {
            // 先子后父清空（savedModel → provider → sksp，scrubAll 同序），再按先父后子写回。
            await tx.get(SqliteSavedModelRepository).scrubBackupRows();
            await tx.get(SqliteProviderRepository).scrubBackupRows();
            await tx.get(SqliteSkspSecretsRepository).scrubBackupRows();
            await tx.get(SqliteProviderRepository).restoreBackupRows(snapshot.llm_provider);
            await tx.get(SqliteSavedModelRepository).restoreBackupRows(snapshot.llm_saved_model);
            await tx.get(SqliteSkspSecretsRepository).restoreBackupRows(snapshot.sksp_secrets);
        });
    }

    /** 按先子后父的顺序清空连接（或 ATTACH 前缀）下的三张表，避免 FK 约束。 */
    private async scrubAll(conn: TdbcConnection, alias?: string): Promise<void> {
        const repos = Transactional.scoped(conn);
        await repos.get(SqliteSavedModelRepository).scrubBackupRows(alias);
        await repos.get(SqliteProviderRepository).scrubBackupRows(alias);
        await repos.get(SqliteSkspSecretsRepository).scrubBackupRows(alias);
    }
}

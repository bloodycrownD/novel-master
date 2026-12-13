/**
 * 服务商三表备份快照的读写仓储：dump / scrub / ATTACH 副本清空 / 单事务 restore
 * 的跨表编排（自 repo/provider/provider-table-snapshot 归位，表级 SQL 随「写进各表
 * 所属仓储」分到 provider / saved-model / sksp 的 impl，本类只留顺序、事务与
 * ATTACH/DETACH 两条连接级语句）。
 *
 * 服务商表按连接现造（事务内用回调给的 tx 现造，行为不变）；快照的服务级校验
 * （显示名非空、协议枚举、模型命中服务商主键）住导入管理器，restore 的前置门在事务外。
 *
 * @module domain/repo/db-backup/provider-table-backup.repository
 */

import type { TdbcConnection } from "@/api/driver/tdbc.js";
import type { ProviderTableSnapshot } from "@/api/model/backup/provider-tables.js";
import { SqlTemplateParser } from "@/internal/infra/sql-template/index.js";
import { TdbcTemplate } from "@/internal/infra/tdbc/logic/template-helper.js";
import { ProviderBackupSql } from "@/internal/generated/sql/provider/provider_backup.mapper.generated.js";
import { SqliteProviderRepository } from "@/internal/domain/repo/provider/impl/sqlite-provider.repository.js";
import { SqliteSavedModelRepository } from "@/internal/domain/repo/provider/impl/sqlite-saved-model.repository.js";
import { SqliteSkspSecretsRepository } from "@/internal/domain/repo/sksp/impl/sqlite-sksp-secrets.repository.js";
import type { ProviderTableBackupRepository } from "../port/provider-table-backup.port.js";

/** TDBC-backed provider-table backup repository. */
export class SqliteProviderTableBackupRepository implements ProviderTableBackupRepository {
    private readonly parser = new SqlTemplateParser();

    constructor(private readonly conn: TdbcConnection) {}

    async dump(): Promise<ProviderTableSnapshot> {
        const sksp = new SqliteSkspSecretsRepository(this.conn);
        const provider = new SqliteProviderRepository(this.conn);
        const savedModel = new SqliteSavedModelRepository(this.conn);
        return {
            sksp_secrets: await sksp.dumpBackupRows(),
            llm_provider: await provider.dumpBackupRows(),
            llm_saved_model: await savedModel.dumpBackupRows(),
        };
    }

    // nm-style: keep-public — 主库三表清空的 fixture 接缝（自 provider-table-snapshot 同名成员随迁）：生产清空走 scrubInDatabase（ATTACH 副本路径）与 restore（事务内 scrubAll），主库裸清空仅测试 setup 消费；生产没有等价入口，测试经它隔离表状态。
    async scrub(): Promise<void> {
        await this.scrubAll(this.conn);
    }

    async scrubInDatabase(attachPath: string, alias: string): Promise<void> {
        await TdbcTemplate.execute(this.conn, this.parser, ProviderBackupSql.attachDatabase, { attachPath, alias });
        try {
            await this.scrubAll(this.conn, alias);
        } finally {
            await TdbcTemplate.execute(this.conn, this.parser, ProviderBackupSql.detachDatabase, { alias });
        }
    }

    async restore(snapshot: ProviderTableSnapshot): Promise<void> {
        await this.conn.transaction(async (tx) => {
            await this.scrubAll(tx);
            await new SqliteProviderRepository(tx).restoreBackupRows(snapshot.llm_provider);
            await new SqliteSavedModelRepository(tx).restoreBackupRows(snapshot.llm_saved_model);
            await new SqliteSkspSecretsRepository(tx).restoreBackupRows(snapshot.sksp_secrets);
        });
    }

    /** 按先子后父的顺序清空连接（或 ATTACH 前缀）下的三张表，避免 FK 约束。 */
    private async scrubAll(conn: TdbcConnection, alias?: string): Promise<void> {
        await new SqliteSavedModelRepository(conn).scrubBackupRows(alias);
        await new SqliteProviderRepository(conn).scrubBackupRows(alias);
        await new SqliteSkspSecretsRepository(conn).scrubBackupRows(alias);
    }
}

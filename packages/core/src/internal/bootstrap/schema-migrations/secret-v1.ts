import type { TdbcConnection } from "@/api/driver/tdbc.js";
import type { Row } from "@/api/driver/tdbc.js";
import { assert } from "@/api/common/util/assert.js";
import { LogFactory } from "@/api/common/log/log-factory.js";
import { TdbcTemplate } from "@/internal/infra/tdbc/logic/tdbc-template.js";
import { SecretSql } from "@/internal/generated/sql/secret/secret.mapper.generated.js";
import { SecretMigrationSql } from "@/internal/generated/migration/secret_migration.mapper.generated.js";
import { KkvSql } from "@/internal/generated/sql/kkv/kkv.mapper.generated.js";
import type { SchemaMigration, SchemaMigrationHooks, SchemaMigrationSecrets } from "./schema-migration.js";
import type { SecretCipher } from "@/api/driver/secret-cipher.js";

const log = LogFactory.create("bootstrap.migration.secret-v1");

/** DDL 通道豁免 mapper 的先例（migration-ddl.ts）：CREATE/DROP/ALTER 语句不进 mapper xml。 */
const DROP_LEGACY_SECRET_TABLE_SQL = "DROP TABLE IF EXISTS sksp_secrets";

/**
 * 密钥表重做：旧表 sksp_secrets 的每一行解开再按新方式加密，写进 secret，然后删旧表。
 * 解不开的行（换过设备或用户的密文）跳过，用户重新填写即可。
 */
export const SecretV1: SchemaMigration = {
    id: "secret-v1",
    async up(tx: TdbcConnection, hooks?: SchemaMigrationHooks, secrets?: SchemaMigrationSecrets): Promise<void> {
        const tdbcTemplate = new TdbcTemplate(tx);
        await dropFetchedModelCache(tdbcTemplate);
        const legacyTables = await tdbcTemplate.query<{ n: number }>(SecretMigrationSql.countLegacyTable, {});
        if (Number(legacyTables[0]?.n ?? 0) === 0) {
            return;
        }
        assert(secrets != null, "secret-v1: 旧表 sksp_secrets 还在，但启动装配没有传入密钥加密零件");
        const cipher = secrets.secretCipher;
        hooks?.onStep?.("1");
        const legacyRows = await tdbcTemplate.query<Row>(SecretMigrationSql.queryLegacyRows, {});
        let moved = 0;
        let skipped = 0;
        for (const row of legacyRows) {
            const ref = String(row.ref);
            const plain = await reencrypt(tdbcTemplate, cipher, ref, row.ciphertext, row.iv);
            if (plain) {
                moved += 1;
            } else {
                skipped += 1;
            }
        }
        // 一行都没搬成却有要跳过的：多半是系统的钥匙串或 Keystore 这会儿用不了，不是个别密文的问题。
        // 这时停下并回滚，旧表原样留着，下次启动再试；继续下去会把全部密钥丢掉。
        if (moved === 0 && skipped > 0) {
            throw new Error(`[secret-v1] 旧表 ${legacyRows.length} 行一条都没搬成，中止并保留旧表`);
        }
        await tdbcTemplate.execute(DROP_LEGACY_SECRET_TABLE_SQL, {});
        log.info(`migration moved ${moved} secret(s) into secret, skipped ${skipped}, dropped sksp_secrets`);
    },
};

/** 「拉取模型」的名单不再缓存，键值表里旧模块 nm-model-suggestions 的行一并清掉。 */
async function dropFetchedModelCache(tdbcTemplate: TdbcTemplate): Promise<void> {
    const module = "nm-model-suggestions";
    const keys = await tdbcTemplate.query<Row>(KkvSql.listKeysByModule, { module });
    for (const row of keys) {
        await tdbcTemplate.execute(KkvSql.deleteByKey, { module, key: String(row.key) });
    }
    if (keys.length > 0) {
        log.info(`migration dropped ${keys.length} fetched model cache row(s)`);
    }
}

/** 解开旧密文再按新方式加密写进 secret；解不开返回 false。 */
async function reencrypt(tdbcTemplate: TdbcTemplate, cipher: SecretCipher, ref: string, ciphertext: unknown, iv: unknown): Promise<boolean> {
    try {
        const plain = await cipher.decryptLegacy(ref, ciphertext, iv);
        if (plain == null) {
            log.warn("旧密钥解不开，跳过；用户重新填写即可", { ref });
            return false;
        }
        const encrypted = await cipher.encrypt(ref, plain);
        await tdbcTemplate.execute(SecretSql.insert, { ref, ciphertext: encrypted, algo: cipher.algo, updatedAtMs: Date.now() });
        return true;
    } catch (error) {
        log.warn("旧密钥解不开，跳过；用户重新填写即可", { ref, error });
        return false;
    }
}

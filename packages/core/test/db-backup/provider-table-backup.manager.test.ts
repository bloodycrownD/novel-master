import assert from "node:assert/strict";
import {  mkdtemp, rm  } from "node:fs/promises";
import {  tmpdir  } from "node:os";
import {  join  } from "node:path";
import {  after, before, describe, it  } from "node:test";
import { TdbcOpen } from "@novel-master/core/common";
import type { TdbcConnection } from "@novel-master/core/driver/tdbc"
import { type ProviderTableSnapshot } from "@novel-master/core/model/backup"
import { ProviderTableBackupManager } from "../../src/internal/domain/manager/db-backup/provider-table-backup.manager.js";
import { ImportDatabaseBackup } from "../../src/internal/domain/manager/maintenance/import-database-backup.manager.js";
import {  NOVEL_MASTER_SCHEMA_STATEMENTS, NovelMasterBootstrap  } from "../../src/internal/bootstrap/novel-master-bootstrap.js";
import { AppErrorOps } from "@novel-master/core/common";
import {  BETTER_SQLITE3_DRIVER_NAME, BetterSqlite3Register  } from "@novel-master/tdbc-driver-better-sqlite3";
import {  ErrorMessage  } from "../../src/api/common/i18n/error-message.js";
import {  execLegacyModelTable, seedLegacyModelRows  } from "../bootstrap/helpers/legacy-db-fixtures.js";
import { freshCore, getInternalRow } from "../helpers/fresh-core.js";
import { unwrap } from "../helpers/result-unwrap.js";

const NOW_MS = 1_700_000_000_000;

/** 装一代登记表（providerTableBackupManager / repos 行经 CoreContainer 取件的基础），连接只是条目占位。 */
let genConn: TdbcConnection;

before(async () => {
    BetterSqlite3Register.register();
    genConn = await openRawMemoryDb();
    freshCore(genConn);
});

after(async () => {
    await genConn.close();
});

/** 注册 better-sqlite3 驱动并打开内存库（不 bootstrap）。 */
async function openRawMemoryDb(): Promise<TdbcConnection> {
    BetterSqlite3Register.register();
    return TdbcOpen.open("tdbc:sqlite:file::memory:", {
        driver: BETTER_SQLITE3_DRIVER_NAME,
        filename: ":memory:",
    });
}

async function execBootstrapSchemaDdl(conn: TdbcConnection): Promise<void> {
    for (const sql of NOVEL_MASTER_SCHEMA_STATEMENTS) {
        await conn.execute(sql);
    }
}

/** 注册 better-sqlite3 驱动并打开已 bootstrap 的内存库。 */
async function openMemoryDb(): Promise<TdbcConnection> {
    const conn = await openRawMemoryDb();
    await NovelMasterBootstrap.init(conn);
    return conn;
}

/** 服务商三表备份编排管理器（生产经 providerTableBackupManager 行取）：同一实例操作多个库，连接各方法首参收。 */
const tableBackup = (): ProviderTableBackupManager => getInternalRow("providerTableBackupManager");

const TEST_SAVED_MODEL_ID = "00000000-0000-4000-8000-000000000001";

/** 模拟旧格式目标库：llm_saved_model 无 enabled 列（v24 之前的表形态）。 */
async function connDropModelEnabledColumn(conn: TdbcConnection): Promise<void> {
    await conn.execute("ALTER TABLE llm_saved_model DROP COLUMN enabled");
}

/** 写入测试用服务商与密钥行（与 bootstrap DDL 列对齐）。 */
async function seedTestProviderData(conn: TdbcConnection): Promise<void> {
    await conn.execute(
        `INSERT INTO llm_provider ( id, protocol, base_url, display_name, headers_json, is_builtin, created_at_ms,
    updated_at_ms )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
            "custom-openai",
            "openai",
            "https://api.example.com/v1",
            "Custom OpenAI",
            "{}",
            0,
            NOW_MS,
            NOW_MS,
        ],
    );
    await conn.execute(
        `INSERT INTO llm_saved_model ( id, provider_id, vendor_model_id, model_name, settings_json, created_at_ms,
    updated_at_ms )
    VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
            TEST_SAVED_MODEL_ID,
            "custom-openai",
            "gpt-test",
            "GPT Test",
            '{"temperature":0.7}',
            NOW_MS,
            NOW_MS,
        ],
    );
    await conn.execute(
        `INSERT INTO secret ( ref, ciphertext, algo, updated_at_ms )
    VALUES (?, ?, ?, ?)`,
        [
            "provider/custom-openai/apiKey",
            "ciphertext-test",
            "dpapi-v1",
            NOW_MS,
        ],
    );
    await conn.execute(
        `INSERT INTO mcp_server ( id, description, enabled, transport_type, url, auth_type, secret_ref, config_json,
    tools_json, created_at_ms, updated_at_ms )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
            "test-mcp",
            "Test MCP",
            1,
            "http",
            "https://mcp.example.com/mcp",
            "bearer",
            "mcp/test-mcp/bearer",
            '{"timeoutMs":120000}',
            "{}",
            NOW_MS,
            NOW_MS,
        ],
    );
}

/** 统计服务商三表与 MCP 表总行数。 */
async function countProviderRows(conn: TdbcConnection): Promise<number> {
    let total = 0;
    for (const table of [
        "secret",
        "llm_provider",
        "llm_saved_model",
        "mcp_server",
    ] as const) {
        const rows = await conn.query<{ count: number }>(
            `SELECT COUNT(*) AS count FROM ${table}`,
        );
        total += Number(rows[0]!.count);
    }
    return total;
}

/** 将快照按表名排序后序列化，便于断言行级相等。 */
function normalizeSnapshot(snapshot: ProviderTableSnapshot): string {
    const normalized: Record<string, unknown[]> = {};
    for (const table of [
        "secret",
        "llm_provider",
        "llm_saved_model",
        "mcp_server",
    ] as const) {
        normalized[table] = [...snapshot[table]].sort((a, b) =>
            JSON.stringify(a).localeCompare(JSON.stringify(b)),
        );
    }
    return JSON.stringify(normalized);
}

/** 构造一份与 seedTestProviderData 等价的快照，供非法变体用例改写后注入。 */
function buildValidSnapshot(): ProviderTableSnapshot {
    return {
        llm_provider: [
            {
                id: "custom-openai",
                builtin_key: null,
                protocol: "openai",
                base_url: "https://api.example.com/v1",
                display_name: "Custom OpenAI",
                headers_json: "{}",
                body_params_json: "{}",
                is_builtin: 0,
                created_at_ms: NOW_MS,
                updated_at_ms: NOW_MS,
            },
        ],
        llm_saved_model: [
            {
                id: TEST_SAVED_MODEL_ID,
                provider_id: "custom-openai",
                vendor_model_id: "gpt-test",
                model_name: "GPT Test",
                settings_json: '{"temperature":0.7}',
                enabled: 1,
                created_at_ms: NOW_MS,
                updated_at_ms: NOW_MS,
            },
        ],
        secret: [
            {
                ref: "provider/custom-openai/apiKey",
                ciphertext: "ciphertext-test",
                algo: "dpapi-v1",
                updated_at_ms: NOW_MS,
            },
        ],
        mcp_server: [
            {
                id: "test-mcp",
                description: "Test MCP",
                enabled: 1,
                transport_type: "http",
                url: "https://mcp.example.com/mcp",
                auth_type: "bearer",
                secret_ref: "mcp/test-mcp/bearer",
                config_json: '{"timeoutMs":120000}',
                tools_json: "{}",
                created_at_ms: NOW_MS,
                updated_at_ms: NOW_MS,
            },
        ],
    };
}

describe("provider-table-backup", () => {
    it("DB-1: scrub 后三张服务商表行数为 0", async () => {
        const conn = await openMemoryDb();
        try {
            await seedTestProviderData(conn);
            assert.ok((await countProviderRows(conn)) > 0);
            unwrap(await tableBackup().scrub(conn));
            assert.equal(await countProviderRows(conn), 0);
        } finally {
            await conn.close();
        }
    });

    it("DB-2: dump → 新库 scrub → restore 后数据一致", async () => {
        const source = await openMemoryDb();
        const target = await openMemoryDb();
        try {
            await seedTestProviderData(source);
            const snapshot = unwrap(await tableBackup().dump(source));

            unwrap(await tableBackup().scrub(target));
            unwrap(await tableBackup().restore(target, snapshot));

            assert.equal(
                normalizeSnapshot(unwrap(await tableBackup().dump(target))),
                normalizeSnapshot(snapshot),
            );
        } finally {
            await source.close();
            await target.close();
        }
    });

    it("DB-3: ATTACH 副本 scrub 后附件库无服务商行且主库不变", async () => {
        const dir = await mkdtemp(join(tmpdir(), "nm-db-backup-"));
        const attachPath = join(dir, "export.db");
        const mainConn = await openMemoryDb();

        try {
            await seedTestProviderData(mainConn);
            const mainRowsBefore = await countProviderRows(mainConn);

            const exportConn = await TdbcOpen.open(`tdbc:sqlite:file:${attachPath}`, {
                driver: BETTER_SQLITE3_DRIVER_NAME,
            });
            await NovelMasterBootstrap.init(exportConn);
            await seedTestProviderData(exportConn);
            assert.ok((await countProviderRows(exportConn)) > 0);
            await exportConn.close();

            unwrap(await tableBackup().scrubInDatabase(mainConn, attachPath, "export_db"));

            assert.equal(await countProviderRows(mainConn), mainRowsBefore);

            const verifyConn = await TdbcOpen.open(`tdbc:sqlite:file:${attachPath}`, {
                driver: BETTER_SQLITE3_DRIVER_NAME,
            });
            assert.equal(await countProviderRows(verifyConn), 0);
            await verifyConn.close();
        } finally {
            await mainConn.close();
            await rm(dir, { recursive: true, force: true });
        }
    });

    it("T-SM9：legacy snapshot restore 后 rebootstrap 触发 v1 path A", async () => {
        // Step 22 后最低支持 v1.4.08：legacy saved_model 表（无 id 列）会被
        // assertMinimumBaseline fail-fast 拦下，本用例场景已由 baseline-check 覆盖。
        // 原「path A 表重建」逻辑随 saved-model-identity-v1 退役而退役，不再走 runner。
        const source = await openRawMemoryDb();
        const target = await openRawMemoryDb();
        try {
            await execLegacyModelTable(source);
            await seedLegacyModelRows(source);
            await execBootstrapSchemaDdl(source);
            const snapshot = unwrap(await tableBackup().dump(source));

            await execLegacyModelTable(target);
            await execBootstrapSchemaDdl(target);
            unwrap(await tableBackup().scrub(target));
            unwrap(await tableBackup().restore(target, snapshot));
            await assert.rejects(
                NovelMasterBootstrap.init(target),
                (err: unknown) => {
                    const descriptor = ErrorMessage.userOf(err);
                    return descriptor != null && descriptor.key === "error.infra.baseline_too_old";
                },
                "legacy saved_model 表无 id 列 → 应被 baseline 检查拦下",
            );
        } finally {
            await source.close();
            await target.close();
        }
    });
});

describe("导入前快照校验闸门 (T-SC12)", () => {
    it("T-SC12a：非法 protocol 被拒，主库未被 scrub", async () => {
        const conn = await openMemoryDb();
        try {
            await seedTestProviderData(conn);
            const before = await countProviderRows(conn);

            const snapshot = buildValidSnapshot();
            (snapshot.llm_provider[0]! as Record<string, unknown>).protocol =
                "unknown-protocol";

            const validation = new ImportDatabaseBackup()["validateSnapshot"](snapshot);
            assert.ok(!validation.ok);
            assert.ok(AppErrorOps.is(validation.error, "DB_BACKUP_PROVIDER_ROW_PROTOCOL_INVALID"));
            assert.equal(validation.error.details?.["table"], "llm_provider");
            // 校验在事务外先行，restore 不会被调用，主库行数应保持原样
            assert.equal(await countProviderRows(conn), before);
        } finally {
            await conn.close();
        }
    });

    it("T-SC12b：空 display_name 被拒", async () => {
        const snapshot = buildValidSnapshot();
        (snapshot.llm_provider[0]! as Record<string, unknown>).display_name =
            "   ";
        const validation = new ImportDatabaseBackup()["validateSnapshot"](snapshot);
        assert.ok(!validation.ok);
        assert.ok(AppErrorOps.is(validation.error, "DB_BACKUP_PROVIDER_ROW_DISPLAY_NAME_EMPTY"));
    });

    it("T-SC12c：saved_model 悬空 provider_id 被拒", async () => {
        const snapshot = buildValidSnapshot();
        (snapshot.llm_saved_model[0]! as Record<string, unknown>).provider_id =
            "nonexistent-provider";
        const validation = new ImportDatabaseBackup()["validateSnapshot"](snapshot);
        assert.ok(!validation.ok);
        assert.ok(AppErrorOps.is(validation.error, "DB_BACKUP_DANGLING_SAVED_MODEL"));
        assert.equal(validation.error.details?.["table"], "llm_saved_model");
    });

    it("T-SC12d：secret 缺 ciphertext 被拒", async () => {
        const snapshot = buildValidSnapshot();
        delete (snapshot.secret[0]! as Record<string, unknown>).ciphertext;
        const validation = new ImportDatabaseBackup()["validateSnapshot"](snapshot);
        assert.ok(!validation.ok);
        assert.ok(AppErrorOps.is(validation.error, "DB_BACKUP_SECRET_ROW_CIPHERTEXT_MISSING"));
    });

    it("T-SC12e：合法快照仍能正常 restore", async () => {
        const conn = await openMemoryDb();
        try {
            unwrap(await tableBackup().scrub(conn));
            const snapshot = buildValidSnapshot();
            unwrap(await tableBackup().restore(conn, snapshot));
            assert.ok((await countProviderRows(conn)) > 0);
        } finally {
            await conn.close();
        }
    });

    it("A-2a：新端快照（含 enabled 列）restore 到无该列的旧格式表 → 成功，其余列正确写入", async () => {
        // 跨版本备份闭环：新端 dump 出的 llm_saved_model 行带 enabled，目标库是
        // 旧格式（该列不存在）——列交集过滤把 enabled 丢弃、按 DEFAULT 落 1，
        // 不再 SQL 报错进 DB_BACKUP_REPLACE_INCOMPLETE。
        const source = await openMemoryDb();
        const target = await openMemoryDb();
        try {
            await seedTestProviderData(source);
            const snapshot = unwrap(await tableBackup().dump(source));
            assert.ok(snapshot.llm_saved_model.every((row) => "enabled" in row), "前置：新端 dump 带 enabled 列");

            await connDropModelEnabledColumn(target);
            unwrap(await tableBackup().scrub(target));
            unwrap(await tableBackup().restore(target, snapshot));

            const rows = await target.query<{ id: string; model_name: string; created_at_ms: number }>("SELECT id, model_name, created_at_ms FROM llm_saved_model");
            assert.equal(rows.length, 1);
            assert.equal(rows[0]!.id, TEST_SAVED_MODEL_ID);
            assert.equal(rows[0]!.model_name, "GPT Test");
            assert.equal(rows[0]!.created_at_ms, NOW_MS);
        } finally {
            await source.close();
            await target.close();
        }
    });

    it("A-2b：快照行带目标表不认识的列 → 丢弃该列不失败，其余列写入", async () => {
        const conn = await openMemoryDb();
        try {
            const snapshot = buildValidSnapshot();
            (snapshot.llm_saved_model[0]! as Record<string, unknown>)["future_column"] = "unknown-to-target";
            unwrap(await tableBackup().scrub(conn));
            unwrap(await tableBackup().restore(conn, snapshot));

            const rows = await conn.query<{ id: string; vendor_model_id: string }>("SELECT id, vendor_model_id FROM llm_saved_model");
            assert.equal(rows.length, 1, "restore 不因未知列失败");
            assert.equal(rows[0]!.id, TEST_SAVED_MODEL_ID);
            assert.equal(rows[0]!.vendor_model_id, "gpt-test");
        } finally {
            await conn.close();
        }
    });

    it("A-2c：快照行 enabled=0 restore 后保留关闭态，不被 DEFAULT 打回 1", async () => {
        const source = await openMemoryDb();
        const target = await openMemoryDb();
        try {
            await seedTestProviderData(source);
            await source.execute("UPDATE llm_saved_model SET enabled = 0 WHERE id = ?", [TEST_SAVED_MODEL_ID]);
            const snapshot = unwrap(await tableBackup().dump(source));
            unwrap(await tableBackup().scrub(target));
            unwrap(await tableBackup().restore(target, snapshot));

            const rows = await target.query<{ id: string; enabled: number }>("SELECT id, enabled FROM llm_saved_model");
            assert.equal(rows.length, 1);
            assert.equal(rows[0]!.enabled, 0);
        } finally {
            await source.close();
            await target.close();
        }
    });
});

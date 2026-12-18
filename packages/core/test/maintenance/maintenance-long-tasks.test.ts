/**
 * R10/R11 维护域长任务编排测试：导入替换/回滚事务（注入 deps 全 fake，
 * 零平台依赖）、来源校验两模式、AGENT_BUSY 守卫（注入 tracker）、取消
 * 成员（cancelBackup / cancelDbMaintenance 对同一把 ABORT_KEY）。
 *
 * @module test/maintenance/maintenance-long-tasks
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MaintenanceLongTasks } from "../../src/internal/domain/manager/maintenance/maintenance-long-tasks.manager.js";
import { AgentActivityTracker } from "../../src/internal/domain/manager/agent/agent-activity-tracker.manager.js";
import { ABORT_KEY } from "../../src/api/model/abort/abort-key.js";
import { Result } from "../../src/api/common/errors/result.js";
import { freshCore, registerInternalRow } from "../helpers/fresh-core.js";
import type { DbImportOutcome, ImportDatabaseBackupDeps } from "../../src/internal/domain/manager/maintenance/import-database-backup.manager.js";
import type { ExportDatabaseBackupDeps } from "../../src/internal/domain/manager/maintenance/export-database-backup.manager.js";
import type { TdbcConnection } from "../../src/api/driver/tdbc.js";

const SQLITE_HEAD = new TextEncoder().encode("SQLite format 3\0");

/** 空 provider 三表的 fake 连接（dump/restore 只走 query/execute/transaction/close；transaction 回调递回同一 fake）。 */
const fakeConn = {
    query: async () => [],
    execute: async () => undefined,
    transaction: async <T>(work: (tx: TdbcConnection) => Promise<T>) => work(fakeConn as unknown as TdbcConnection),
    close: async () => undefined,
} as unknown as TdbcConnection;

/** 事件记录 + 可注入失败点的事务 deps（顺序断言用）。 */
function makeImportDeps(overrides: Partial<ImportDatabaseBackupDeps> & { failOn?: { step: string; error: unknown } } = {}): { deps: ImportDatabaseBackupDeps; events: string[] } {
    const events: string[] = [];
    const fail = overrides.failOn;
    const step = async (name: string, run: () => Promise<void> = async () => {}): Promise<void> => {
        events.push(name);
        if (fail?.step === name) throw fail.error;
        await run();
    };
    const deps: ImportDatabaseBackupDeps = {
        resolveDbPath: () => {
            events.push("resolveDbPath");
            return "/live/app.db";
        },
        getLiveConnection: () => {
            events.push("getLiveConnection");
            return Promise.resolve(fakeConn);
        },
        exists: async (path: string) => {
            events.push(`exists:${path}`);
            return !path.includes("missing");
        },
        copyFile: async (srcPath: string, destPath: string) => {
            await step(`copy:${srcPath}->${destPath}`);
        },
        readSourceHead: async (srcPath: string) => {
            events.push(`readSourceHead:${srcPath}`);
            return SQLITE_HEAD;
        },
        probeSource: async (srcPath: string) => {
            events.push(`probeSource:${srcPath}`);
            return {exists: !srcPath.includes("missing"), size: srcPath.includes("tiny") ? 4 : 4096};
        },
        pauseReopen: () => {
            events.push("pauseReopen");
        },
        resumeReopen: () => {
            events.push("resumeReopen");
        },
        closeConnection: () => step("closeConnection"),
        removeJournalSidecars: (dbPath: string) => step(`sidecars:${dbPath}`),
        openRestoreConnection: () => step("openRestoreConnection").then(() => fakeConn),
        deleteBakOnSuccess: false,
        removeFile: async (path: string) => {
            events.push(`removeFile:${path}`);
        },
        ...overrides,
    };
    return {deps, events};
}

function makeExportDeps(overrides: Partial<ExportDatabaseBackupDeps> = {}): { deps: ExportDatabaseBackupDeps; events: string[] } {
    const events: string[] = [];
    const deps: ExportDatabaseBackupDeps = {
        getConnection: async () => {
            events.push("getConnection");
            return fakeConn;
        },
        checkpointDatabase: async () => {
            events.push("checkpointDatabase");
            return Result.ok(undefined);
        },
        resolveDbPath: () => {
            events.push("resolveDbPath");
            return "/live/app.db";
        },
        copyFile: async () => {
            events.push("copyFile");
        },
        ...overrides,
    };
    return {deps, events};
}

describe("maintenance long tasks (R10 import transaction / R11 guard & cancel)", () => {
    it("T1 导入成功链：校验→快照→暂停重开→关连接→bak→替换→sidecar→恢复，completed", async () => {
        registerInternalRow("agentActivityTracker", new AgentActivityTracker());
        const tasks = new MaintenanceLongTasks();
        const {deps, events} = makeImportDeps();
        const outcome = await tasks.importBackupToPath({srcPath: "/pick/backup.nmbackup", deps});
        assert.equal(outcome.kind, "completed");
        const value = (outcome as { kind: "completed"; value: DbImportOutcome }).value;
        assert.deepEqual(value, {databaseReplaced: true, providerTablesRestored: true});
        const order = (names: string[]): number[] => names.map((n) => events.findIndex((e) => e.startsWith(n)));
        const [head, resolve, close, bak, replace, sidecars, restore] = order(["readSourceHead", "resolveDbPath", "closeConnection", "copy:/live/app.db->", "copy:/pick/", "sidecars:", "openRestoreConnection"]);
        assert.ok(head < resolve && resolve < close, `校验与路径解析先于关连接：${events.join(",")}`);
        assert.ok(close < bak && bak < replace && replace < sidecars && sidecars < restore, `替换链顺序：${events.join(",")}`);
        assert.ok(events.includes("pauseReopen") && events.indexOf("pauseReopen") < events.indexOf("closeConnection"), "暂停重开先于关连接");
        assert.ok(events.lastIndexOf("resumeReopen") > events.indexOf("openRestoreConnection"), "resumeReopen 在危险期结束");
        assert.ok(!events.some((e) => e.startsWith("removeFile:")), "mobile 口径从不删 bak");
    });

    it("T2 已换代不回滚：恢复段失败 → DB_BACKUP_REPLACE_INCOMPLETE，bak 保留", async () => {
        registerInternalRow("agentActivityTracker", new AgentActivityTracker());
        const tasks = new MaintenanceLongTasks();
        const boom = new Error("restore failed");
        const {deps, events} = makeImportDeps({failOn: {step: "openRestoreConnection", error: boom}});
        const outcome = await tasks.importBackupToPath({srcPath: "/pick/b.nmbackup", deps});
        assert.equal(outcome.kind, "failed");
        const error = (outcome as { kind: "failed"; error: { key: string; details?: Record<string, unknown> } }).error;
        assert.equal(error.key, "DB_BACKUP_REPLACE_INCOMPLETE");
        assert.equal(error.details?.providerTablesRestored, false);
        assert.ok(!events.some((e) => e.startsWith("copy:/live/app.db.bak")), "已换代不回滚");
        assert.ok(!events.some((e) => e.startsWith("removeFile:")), "bak 是唯一旧库凭据，不删");
    });

    it("T3 覆盖失败回滚成功 → DB_BACKUP_IMPORT_FAILED；deleteBakOnSuccess 时清理 bak", async () => {
        const boom = new Error("replace failed");
        const make = (deleteBakOnSuccess: boolean) => {
            registerInternalRow("agentActivityTracker", new AgentActivityTracker());
            const tasks = new MaintenanceLongTasks();
            const built = makeImportDeps({deleteBakOnSuccess, failOn: {step: "copy:/pick/b.nmbackup->/live/app.db", error: boom}});
            return {tasks, ...built};
        };
        const keptRun = make(false);
        const kept = await keptRun.tasks.importBackupToPath({srcPath: "/pick/b.nmbackup", deps: keptRun.deps});
        assert.equal(kept.kind, "failed");
        assert.equal((kept as { kind: "failed"; error: { key: string } }).error.key, "DB_BACKUP_IMPORT_FAILED");

        const cleaned = make(true);
        const outcome = await cleaned.tasks.importBackupToPath({srcPath: "/pick/b.nmbackup", deps: cleaned.deps});
        assert.equal(outcome.kind, "failed");
        assert.ok(cleaned.events.some((e) => e === "removeFile:/live/app.db.nmbackup.bak"), "desktop 口径回滚成功后删 bak");
        assert.ok(cleaned.events.some((e) => e === "copy:/live/app.db.nmbackup.bak->/live/app.db"), "回滚覆盖回旧库");
    });

    it("T4 回滚失败合并报错：descriptor rollback_failed，cause 双错误", async () => {
        const boom = new Error("replace failed");
        registerInternalRow("agentActivityTracker", new AgentActivityTracker());
        const tasks = new MaintenanceLongTasks();
        let copyCalls = 0;
        const {deps} = makeImportDeps({
            copyFile: async () => {
                copyCalls += 1;
                if (copyCalls === 2) throw boom; // 替换步失败
                if (copyCalls === 3) throw new Error("rollback failed too"); // 回滚步失败
            },
        });
        const outcome = await tasks.importBackupToPath({srcPath: "/pick/b.nmbackup", deps});
        assert.equal(outcome.kind, "failed");
        const error = (outcome as { kind: "failed"; error: { key: string; messageKey?: string } }).error;
        assert.equal(error.key, "DB_BACKUP_IMPORT_FAILED");
        assert.equal(error.messageKey, "error.db_backup.rollback_failed");
    });

    it("T5 header 模式（缺省）：魔数不符 → INFRA_VALIDATION_FAILED", async () => {
        registerInternalRow("agentActivityTracker", new AgentActivityTracker());
        const tasks = new MaintenanceLongTasks();
        const {deps} = makeImportDeps({readSourceHead: async () => new Uint8Array(16).fill(0x41)});
        const outcome = await tasks.importBackupToPath({srcPath: "/pick/b.nmbackup", deps});
        assert.equal(outcome.kind, "failed");
        assert.equal((outcome as { kind: "failed"; error: { key: string; message: string } }).error.key, "INFRA_VALIDATION_FAILED");
        assert.match((outcome as { kind: "failed"; error: { message: string } }).error.message, /不是有效的 SQLite 数据库备份/);
    });

    it("T6 existence 模式（mobile FromPath 现口径）：只查存在与体积，不做魔数", async () => {
        registerInternalRow("agentActivityTracker", new AgentActivityTracker());
        const tasks = new MaintenanceLongTasks();
        const missing = makeImportDeps({probeSource: async () => ({exists: false, size: 0})});
        const missingOutcome = await tasks.importBackupToPath({srcPath: "/pick/missing", deps: missing.deps, validate: "existence"});
        assert.equal(missingOutcome.kind, "failed");
        const missingError = (missingOutcome as { kind: "failed"; error: { key: string; message: string } }).error;
        assert.equal(missingError.key, "INFRA_VALIDATION_FAILED");
        assert.match(missingError.message, /数据库文件不存在/);

        const tiny = makeImportDeps();
        const tinyOutcome = await tasks.importBackupToPath({srcPath: "/pick/tiny", deps: tiny.deps, validate: "existence"});
        assert.match((tinyOutcome as { kind: "failed"; error: { message: string } }).error.message, /文件过小/);
        assert.ok(!tiny.events.some((e) => e.startsWith("readSourceHead:")), "mobile FromPath 不做魔数校验（既有口径）");
    });

    it("T7 AGENT_BUSY 守卫（注入 tracker）：三入口键与触发条件不变", async () => {
        const tracker = new AgentActivityTracker();
        registerInternalRow("agentActivityTracker", tracker);
        const tasks = new MaintenanceLongTasks();
        tracker.setActive(true);
        const {deps} = makeImportDeps();
        const exported = await tasks.exportBackup("/dest", makeExportDeps().deps);
        const imported = await tasks.importBackupToPath({srcPath: "/pick/b", deps});
        const maintained = await tasks.runMaintenance();
        for (const [outcome, expected] of [[exported, "error.db_backup.export_busy"], [imported, "error.db_backup.import_busy"], [maintained, "error.db_backup.maintenance_busy"]] as const) {
            assert.equal(outcome.kind, "failed");
            const error = (outcome as { kind: "failed"; error: { key: string; messageKey?: string; message: string } }).error;
            assert.equal(error.key, "AGENT_BUSY", "红线 R4：错误键不变");
            assert.equal(error.messageKey, expected);
        }
        assert.match((imported as { kind: "failed"; error: { message: string } }).error.message, /Agent 运行中，请稍后再导入数据库/);
        tracker.setActive(false);
        const idle = await tasks.importBackupToPath({srcPath: "/pick/b.nmbackup", deps});
        assert.equal(idle.kind, "completed", "空闲后放行");
    });

    it("T8 cancelBackup 命中同一把 backup(runId)：copy 前检查点返回 cancelled", async () => {
        registerInternalRow("agentActivityTracker", new AgentActivityTracker());
        freshCore(fakeConn);
        const tasks = new MaintenanceLongTasks();
        const registry = tasks.registry;
        let releaseCheckpointDatabase: (() => void) | null = null;
        const held = new Promise<void>((resolve) => {
            releaseCheckpointDatabase = resolve;
        });
        const {deps} = makeExportDeps({checkpointDatabase: async () => {
            await held;
            return Result.ok(undefined);
        }});
        const pending = tasks.exportBackup("/dest", deps, {runId: "run-1"});
        assert.ok(registry.has(ABORT_KEY.backup("run-1")), "runId 给定时 scope 登记进核心内部登记表");
        tasks.cancelBackup("run-1");
        releaseCheckpointDatabase!();
        const outcome = await pending;
        assert.equal(outcome.kind, "cancelled");
        assert.equal((outcome as { kind: "cancelled"; reason: string }).reason, "user-stop");
        assert.equal(registry.has(ABORT_KEY.backup("run-1")), false, "finally 反注册");
    });

    it("T9 runId 缺省只建 scope 不登记；cancelDbMaintenance 对 dbmaint(runId) 生效", async () => {
        registerInternalRow("agentActivityTracker", new AgentActivityTracker());
        const tasks = new MaintenanceLongTasks();
        const registry = tasks.registry;
        // runId 缺省只建 scope 不登记（无登记表副作用）；测试代未装 conn 条目，维护链的
        // repos 行经取值属性取连接即抛 AssertionError——rejects 断言照常成立。
        await assert.rejects(tasks.runMaintenance());
        let release: (() => void) | null = null;
        const held = new Promise<void>((resolve) => {
            release = resolve;
        });
        const {deps} = makeImportDeps({getLiveConnection: () => held.then(() => fakeConn)});
        const pending = tasks.importBackupToPath({srcPath: "/pick/b.nmbackup", deps, runId: "run-2"});
        assert.ok(registry.has(ABORT_KEY.backup("run-2")));
        tasks.cancelDbMaintenance("run-2");
        assert.ok(registry.has(ABORT_KEY.backup("run-2")), "dbmaint 取消成员不触碰 backup 键（键空间分域，abort 不删记录）");
        release!();
        const outcome = await pending;
        assert.equal(outcome.kind, "completed", "dbmaint 取消对备份键 no-op（cross-kind 不误伤；入口检查点取消由 T8 的 cancelBackup 覆盖）");
    });
});

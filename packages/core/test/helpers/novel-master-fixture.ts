/**
 * Shared in-memory DB fixture for integration tests.
 *
 * One connection per test file: declare module-scoped `sharedCtx`, call
 * `novelMasterTestFixture()` once at the top of the file, then use
 * `getNovelMasterTestContext()` inside each `it`.
 */
import {  after, before  } from "node:test";
import {  openNovelMasterTestConnection, type NovelMasterTestContext  } from "./novel-master.js";
import {  freshCore  } from "./fresh-core.js";
import {  PurgeDeletedSoft  } from "../../src/internal/domain/manager/maintenance/purge-deleted.manager.js";

let sharedCtx: NovelMasterTestContext | undefined;

/** Registers before/after hooks for one shared in-memory DB per test file. */
export function novelMasterTestFixture(): void {
    before(async () => {
        sharedCtx = await openNovelMasterTestConnection();
    });
    after(async () => {
        await sharedCtx!.conn.close();
        sharedCtx = undefined;
    });
}

/**
 * Returns the module-scoped test context opened by {@link novelMasterTestFixture}.
 *
 * @throws {Error} When `novelMasterTestFixture()` was not called in this file.
 */
export function getNovelMasterTestContext(): NovelMasterTestContext {
    if (sharedCtx == null) {
        throw new Error("Call novelMasterTestFixture() in this file first");
    }
    return sharedCtx;
}

/** 显式跑一遍软删清理（项目删除方案 §4：删除/重启都不再自动清，测试要清就显式跑）。 */
export async function purgeSoftDeleted(): Promise<void> {
    const { conn } = getNovelMasterTestContext();
    // freshCore 把 ctx.conn 绑回当代条目（防同文件前序用例换装过别的连接），清理体在类内经取值属性取 repos。
    freshCore(conn);
    await new PurgeDeletedSoft().runAll();
}

/** 软删除后的两步：标记 + 显式跑清理，等价旧版「删除即清干净」的断言口径。 */
export async function deleteAndPurge(projectId: string): Promise<void> {
    const { projects } = getNovelMasterTestContext();
    if (!(await projects.deleteByIds([projectId])).ok) throw new Error(`delete failed: ${projectId}`);
    await purgeSoftDeleted();
}

/** Unique suffix for project/session names inside a shared DB. */
export function testIsolationSuffix(): string {
    return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

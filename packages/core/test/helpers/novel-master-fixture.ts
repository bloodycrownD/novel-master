/**
 * Shared in-memory DB fixture for integration tests.
 *
 * One connection per test file: declare module-scoped `sharedCtx`, call
 * `novelMasterTestFixture()` once at the top of the file, then use
 * `getNovelMasterTestContext()` inside each `it`.
 */
import {  after, before  } from "node:test";
import {  openNovelMasterTestConnection, type NovelMasterTestContext  } from "./novel-master.js";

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

/** 软删除后的两步：标记 + 清理，等价旧版「删除即清干净」的断言口径。 */
export async function deleteAndPurge(projectId: string): Promise<void> {
    const { projects, conn } = getNovelMasterTestContext();
    if (!(await projects.delete([projectId])).ok) throw new Error(`delete failed: ${projectId}`);
    // purgeDeleted 端口已收编进 maintenance 的 purge-deleted 任务（变更点 34）。
    const { Maintenance } = await import("../../src/internal/infra/task-scheduler/maintenance-registry.js");
    await Maintenance.runOne(conn, "purge-deleted");
}

/** Unique suffix for project/session names inside a shared DB. */
export function testIsolationSuffix(): string {
    return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

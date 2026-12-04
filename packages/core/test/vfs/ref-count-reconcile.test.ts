/**
 * vfs_revision.ref_count 存量泄漏对账锁（RefCountReconcile + repo.reconcileRefCount）。
 *
 * 病灶原形态：历史删除链对同一 (entry_id, version) 重复减 1（IN 列表同行只更新一次），
 * ref_count 长期偏高——revision 降不到 0、永不被回收（真机副本 7905 行里 1838 行不符）。
 * floor 通道（repairRefCountFloor）只上调不下调；本对账按三类真实持有方一次算齐期望值、
 * 绝对值重置（每条锁一段）：
 *  - **偏高**：手工 +5 模拟泄漏 → detect needsRepair=true、reconcile 回期望、
 *    deleteGlobalOrphans 清掉归零行（泄漏可回收）。
 *  - **偏低**：手工 -1 模拟 → detect needsRepair=true、上调回期望（防误删）。
 *  - **墓碑停放**：ref=1 的墓碑不被清零（第三类持有方）；ref=0 墓碑上调到 1（真机那 1 行）。
 *  - **恰好**：指针 + 活头恰好的库 needsRepair=false。
 *  - **blob 不变量**：对账只 UPDATE ref_count 不碰 content_hash ⇒ vfs_content_blob.ref_count 不变。
 *
 * @module test/vfs/ref-count-reconcile
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { TdbcConnection } from "@/infra/tdbc/ports/connection.port.js";
import { RefCountReconcile } from "@/domain/vfs/logic/ref-count-reconcile.js";
import { LogicalPath } from "@/domain/vfs/logic/vfs-path-mapper.js";
import { SqliteVfsEntryRepository } from "@/domain/vfs/repositories/impl/sqlite-vfs-entry.repository.js";
import { SqliteVfsRevisionRepository } from "@/domain/vfs/repositories/impl/sqlite-vfs-revision.repository.js";
import { getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix } from "../helpers/novel-master-fixture.js";
import { unwrap } from "../helpers/result-unwrap.js";

novelMasterTestFixture();

/** 读取 (entryId, version) 的 ref_count，行已回收时 null。 */
async function refOf(conn: TdbcConnection, entryId: number, version: number): Promise<number | null> {
    const rows = await conn.query<{ ref_count: number }>(`SELECT ref_count FROM vfs_revision WHERE entry_id = ? AND version = ?`, [entryId, version]);
    return rows.length === 0 ? null : Number(rows[0]!.ref_count);
}

/** 全库 vfs_content_blob.ref_count 之和（对账不得触碰）。 */
async function blobRefSum(conn: TdbcConnection): Promise<number> {
    const rows = await conn.query<{ s: number }>(`SELECT COALESCE(SUM(ref_count), 0) AS s FROM vfs_content_blob`);
    return Number(rows[0]!.s);
}

/** 该 entry 的墓碑行（deleted + content_hash IS NULL），无则 null。 */
async function tombstoneOf(conn: TdbcConnection, entryId: number): Promise<{ version: number; ref: number } | null> {
    const rows = await conn.query<{ version: number; ref_count: number }>(`SELECT version, ref_count FROM vfs_revision WHERE entry_id = ? AND status = 'deleted' AND content_hash IS NULL`, [entryId]);
    return rows.length === 0 ? null : { version: Number(rows[0]!.version), ref: Number(rows[0]!.ref_count) };
}

/** 写一个真实文件（活头 revision），返回它的 (entryId, version) 对。 */
async function writeLiveFile(projectId: string, sessionId: string, path: string): Promise<{ entryId: number; version: number }> {
    const ctx = getNovelMasterTestContext();
    const svfs = ctx.sessionVfs(projectId, sessionId);
    await svfs.write(path, `body-${path}`, { versionCheck: false });
    const sk = LogicalPath.scopeKey({ kind: "session", projectId, sessionId });
    const entry = unwrap(await new SqliteVfsEntryRepository(ctx.conn).findByPath(sk, path));
    return { entryId: entry!.entryId, version: unwrap(await svfs.read(path)).version };
}

describe("ref_count 存量泄漏对账（RefCountReconcile）", () => {
    it("偏高行：+5 泄漏后 detect 命中、对账回期望，deleteGlobalOrphans 清掉归零行", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-rc-excess-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const { entryId, version } = await writeLiveFile(project.id, session.id, "/rc-leak.md");
        await ctx.sessionVfs(project.id, session.id).delete("/rc-leak.md");
        // 生产删除后：旧头 ref=0（期望 0，自洽）、墓碑 ref=1（期望 1，自洽）。
        const tomb = await tombstoneOf(ctx.conn, entryId);
        assert.ok(tomb != null, "删除后应留下墓碑行");
        assert.equal(await refOf(ctx.conn, entryId, version), 0);
        assert.equal(tomb.ref, 1);

        // 手工 +5 模拟历史删除链漏减的存量泄漏：current 5 ≫ expected 0。
        await ctx.conn.execute(`UPDATE vfs_revision SET ref_count = ref_count + 5 WHERE entry_id = ? AND version = ?`, [entryId, version]);

        const op = RefCountReconcile.create(ctx.conn);
        assert.equal(op.name, "vfs-ref-count-reconcile");
        assert.equal(op.kind, "repair");
        const detection = unwrap(await op.detect());
        assert.equal(detection.needsRepair, true, "偏高行应命中 needsRepair");
        assert.ok(detection.details?.includes("偏高总量 5"), `details 应报 excess，实际：${detection.details}`);

        // 对账前后 blob ref_count 不变（只 UPDATE ref_count ⇒ content_hash 触发器不 fire）。
        const blobBefore = await blobRefSum(ctx.conn);
        const reconcile = unwrap(await op.repair());
        assert.equal(reconcile, undefined);
        assert.equal(await blobRefSum(ctx.conn), blobBefore, "对账不得触碰 vfs_content_blob.ref_count");

        assert.equal(await refOf(ctx.conn, entryId, version), 0, "偏高行应回到期望值 0");
        const tombAfter = await tombstoneOf(ctx.conn, entryId);
        assert.equal(tombAfter?.ref, 1, "墓碑停放行 ref=1 不被对账清零");

        // 回到期望后归零行可被 GC 正常回收（泄漏已可回收）。
        const swept = await new SqliteVfsRevisionRepository(ctx.conn).deleteGlobalOrphans();
        assert.ok(swept >= 1, `deleteGlobalOrphans 应清掉至少 1 条归零孤儿，实际 ${swept}`);
        assert.equal(await refOf(ctx.conn, entryId, version), null, "归零孤儿 revision 应被物理回收");
        assert.equal((await tombstoneOf(ctx.conn, entryId))?.ref, 1, "墓碑行不被 deleteGlobalOrphans 清掉（ref=1 > 0）");
    });

    it("偏高行对账返回值：rowsExamined/excess/deficit/adjusted 一次算齐", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-rc-numbers-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const { entryId, version } = await writeLiveFile(project.id, session.id, "/rc-numbers.md");
        await ctx.sessionVfs(project.id, session.id).delete("/rc-numbers.md");
        await ctx.conn.execute(`UPDATE vfs_revision SET ref_count = ref_count + 5 WHERE entry_id = ? AND version = ?`, [entryId, version]);

        // 此刻全库只有这一行不符（其余行均生产写入、自洽）。
        const r = await new SqliteVfsRevisionRepository(ctx.conn).reconcileRefCount();
        assert.deepEqual(r, { rowsExamined: 1, excess: 5, deficit: 0, adjusted: 1 });
        assert.equal(await refOf(ctx.conn, entryId, version), 0);
    });

    it("偏低行：-1 后 detect 命中、对账上调回期望，blob 计数不变", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-rc-deficit-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const { entryId, version } = await writeLiveFile(project.id, session.id, "/rc-deficit.md");
        await new SqliteVfsRevisionRepository(ctx.conn).adjustRefCount(entryId, version, -1);
        assert.equal(await refOf(ctx.conn, entryId, version), 0, "前置：活头被误减到 0");

        const op = RefCountReconcile.create(ctx.conn);
        const detection = unwrap(await op.detect());
        assert.equal(detection.needsRepair, true, "偏低行应命中 needsRepair");
        assert.ok(detection.details?.includes("偏低总量 1"), `details 应报 deficit，实际：${detection.details}`);

        const blobBefore = await blobRefSum(ctx.conn);
        const r = await new SqliteVfsRevisionRepository(ctx.conn).reconcileRefCount();
        assert.ok(r.adjusted >= 1, `至少修正了本行，实际 adjusted=${r.adjusted}`);
        assert.equal(await refOf(ctx.conn, entryId, version), 1, "偏低行应上调回期望值 1（活头仍持有）");
        assert.equal(await blobRefSum(ctx.conn), blobBefore, "对账不得触碰 vfs_content_blob.ref_count");
    });

    it("墓碑停放：ref=0 墓碑上调到 1（真机那 1 行），ref=1 墓碑不被清零、GC 收不走", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-rc-tomb-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const { entryId } = await writeLiveFile(project.id, session.id, "/rc-tomb.md");
        await ctx.sessionVfs(project.id, session.id).delete("/rc-tomb.md");
        await new SqliteVfsRevisionRepository(ctx.conn).deleteGlobalOrphans();
        const tomb = await tombstoneOf(ctx.conn, entryId);
        assert.equal(tomb?.ref, 1, "前置：生产路径落墓碑 ref=1");

        // 健康墓碑：期望 1 == 当前 1，不构成不符。
        const healthy = unwrap(await RefCountReconcile.create(ctx.conn).detect());
        assert.equal(healthy.needsRepair, false, "ref=1 墓碑自洽，不应命中");

        // 真机异常形态：墓碑 ref=0（期望 1，偏低）。若不先上调，deleteGlobalOrphans 会把它物理回收。
        await ctx.conn.execute(`UPDATE vfs_revision SET ref_count = 0 WHERE entry_id = ? AND version = ?`, [entryId, tomb!.version]);
        const op = RefCountReconcile.create(ctx.conn);
        assert.equal(unwrap(await op.detect()).needsRepair, true);
        unwrap(await op.repair());
        assert.equal((await tombstoneOf(ctx.conn, entryId))?.ref, 1, "ref=0 墓碑应上调回 1");

        await new SqliteVfsRevisionRepository(ctx.conn).deleteGlobalOrphans();
        assert.equal((await tombstoneOf(ctx.conn, entryId))?.ref, 1, "上调后的墓碑行不被 GC 收走");
    });

    it("指针 + 活头恰好的库：detect needsRepair=false", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-rc-clean-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const paths = ["/rc-clean-1.md", "/rc-clean-2.md"];
        for (const p of paths) await writeLiveFile(project.id, session.id, p);
        // 检查点指针：每对活头 1 + 指针 1 = 期望 2（生产写路径自身自洽）。
        const msg = unwrap(await ctx.messages.append(session.id, "assistant", { blocks: [{ type: "text", text: "rc-clean-turn" }] }));
        await ctx.messageCheckpoint.capture(session.id, project.id, msg.id);

        const detection = unwrap(await RefCountReconcile.create(ctx.conn).detect());
        assert.equal(detection.needsRepair, false, "恰好的库不应命中（前置用例结束时均已对齐）");
    });
});

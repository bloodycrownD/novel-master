/**
 * capture 快照记录端到端：快照瘦身后的截断点模型。
 *
 * - capture 仍先调 `vfsVersionManager.record`：智能体 write / edit 改过但没记版本的文件，
 *   在 capture 时补录版本，之后回滚能保留这一轮改出来的内容；
 * - 截断点取会话 workplace 根下全部版本（含删除版本）的最大值，且只覆盖 workplace 根
 *   （会话 meta 不计入）；
 * - 快照前最后一步是删文件时，截断点就是那个删除版本号（回滚不会让已删文件复活）；
 * - 工作区从未有过版本时写入空串截断点 `''`，从库里读回来仍是空串；
 * - 连续 capture 同内容复用版本，只有内容变了才新增版本行。
 *
 * @module test/message/checkpoint-capture-record
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Path } from "../../src/api/common/util/path.js";
import { openCheckpointDb, checkpointTestId, type CheckpointDb } from "../helpers/checkpoint-db.js";
import { freshCore } from "../helpers/fresh-core.js";
import { unwrap } from "../helpers/result-unwrap.js";

/** 会话 workplace 根路径。 */
const wpRoot = (pid: string, sid: string): string => `/projects/${pid}/sessions/${sid}/workplace`;

/** 某绝对路径的版本行（创建序）。 */
async function revisionsOf(db: CheckpointDb, path: string) {
    return unwrap(await db.revisionRepo.queryByParams({ path }));
}

/** 会话 workplace 根下所有版本行。 */
async function revisionsUnderWorkplace(db: CheckpointDb, pid: string, sid: string) {
    const root = wpRoot(pid, sid);
    const rangeEnd = Path.subtreeRangeEnd(root);
    return (await db.conn.query<{ version: string; path: string; status: string; source: string }>(
        "SELECT version, path, status, source FROM vfs_revision WHERE path >= ? AND path < ? ORDER BY path, rowid",
        [root, rangeEnd],
    )).map((row) => ({ version: row.version, path: row.path, status: row.status, source: row.source }));
}

/** 根下最大版本（没有版本返回 null）。 */
async function maxVersionUnderWorkplace(db: CheckpointDb, pid: string, sid: string): Promise<string | null> {
    const rows = await revisionsUnderWorkplace(db, pid, sid);
    return rows.reduce<string | null>((max, row) => (max == null || row.version > max ? row.version : max), null);
}

async function createSession(db: CheckpointDb, prefix: string): Promise<{ pid: string; sid: string }> {
    const pid = checkpointTestId(`${prefix}-p`);
    const sid = checkpointTestId(`${prefix}-s`);
    await db.createProject(pid);
    await db.createSession(pid, sid);
    return { pid, sid };
}

describe("capture 快照记录（快照瘦身）", () => {
    it("保留 record 调用：智能体 write/edit 改过的文件在 capture 后回滚能保留", async () => {
        const db = await openCheckpointDb();
        try {
            const { pid, sid } = await createSession(db, "cap-record");
            const root = wpRoot(pid, sid);
            const aPath = `${root}/a.md`;
            const bPath = `${root}/b.md`;

            // 基线快照：只有 a.md 的初始内容。
            await db.writeWorkplaceFile(pid, sid, "a.md", "orig");
            const m0 = await db.appendMessage(sid, "user", "base");
            unwrap(await db.messageCheckpoint.capture(sid, pid, m0.id));
            assert.equal((await revisionsOf(db, aPath)).length, 1);

            // 智能体 write + edit：都不记版本，capture 必须补录。
            await db.writeWorkplaceFile(pid, sid, "b.md", "new-b");
            unwrap(await db.vfs.edit(aPath, "orig", "edited"));
            assert.equal((await revisionsOf(db, aPath)).length, 1, "夹具前置：agent edit 不记版本");
            assert.deepEqual(await revisionsOf(db, bPath), [], "夹具前置：agent write 不记版本");

            const m1 = await db.appendMessage(sid, "user", "edited");
            unwrap(await db.messageCheckpoint.capture(sid, pid, m1.id));
            const aRevisions = await revisionsOf(db, aPath);
            const bRevisions = await revisionsOf(db, bPath);
            assert.equal(aRevisions.length, 2, "capture 补录了 edit 后的内容版本");
            assert.equal(aRevisions.at(-1)?.source, "agent");
            assert.equal(bRevisions.length, 1, "capture 补录了 write 出来的文件版本");
            assert.equal(bRevisions[0]?.source, "agent");
            const aHead = unwrap(await db.entryRepo.queryByPath(aPath))?.version;
            assert.equal(aHead, aRevisions.at(-1)?.version, "条目头指向新补录版本");
            const snapshot = await db.snapshotVersionOf(m1.id);
            assert.equal(snapshot, await maxVersionUnderWorkplace(db, pid, sid), "截断点等于根下最大版本");

            // 之后再改一版并拍快照，然后回滚到 m1：agent 改出来的内容要保留。
            await db.writeWorkplaceFile(pid, sid, "a.md", "later-a");
            await db.writeWorkplaceFile(pid, sid, "b.md", "later-b");
            await db.writeWorkplaceFile(pid, sid, "c.md", "later-c");
            const m2 = await db.appendMessage(sid, "user", "later");
            unwrap(await db.messageCheckpoint.capture(sid, pid, m2.id));

            unwrap(await db.sessionFs.rollbackTo(m1.id));
            assert.equal(unwrap(await db.vfs.read(aPath)).content, "edited", "回滚保留 agent edit 后的内容");
            assert.equal(unwrap(await db.vfs.read(bPath)).content, "new-b", "回滚保留 agent write 的内容");
            assert.equal((await db.vfs.read(`${root}/c.md`)).ok, false, "快照之后新建的文件消失");
            const remaining = unwrap(await db.messages.queryByParams({ sessionId: sid }));
            assert.deepEqual(remaining.map((m) => m.id), [m0.id], "m1 及之后的消息被删掉");
        } finally {
            await db.conn.close();
        }
    });

    it("截断点取 workplace 根下最大版本，不含会话 meta 的版本", async () => {
        const db = await openCheckpointDb();
        try {
            const { pid, sid } = await createSession(db, "cap-range");
            const root = wpRoot(pid, sid);
            const keepPath = `${root}/keep.md`;
            const tmpPath = `${root}/tmp/scratch.md`;
            const metaPath = `/projects/${pid}/sessions/${sid}/meta/notes.md`;

            await db.writeWorkplaceFile(pid, sid, "keep.md", "keep");
            await db.writeWorkplaceFile(pid, sid, "tmp/scratch.md", "scratch");
            unwrap(await db.vfs.write(metaPath, "meta"));
            // 先给 workplace 两个文件记版（capture 时会复用），再给 meta 记一版更晚的版本。
            const [keepVersion, tmpVersion] = unwrap(await db.versions.record([keepPath, tmpPath], "user", "valid"));
            const [metaVersion] = unwrap(await db.versions.record([metaPath], "user", "valid"));
            assert.ok(keepVersion != null && tmpVersion != null && metaVersion != null);
            const rootMax = keepVersion! > tmpVersion! ? keepVersion! : tmpVersion!;
            assert.ok(metaVersion! > rootMax, "夹具前置：meta 版本晚于 workplace 根下所有版本");

            const m = await db.appendMessage(sid, "user", "snap");
            unwrap(await db.messageCheckpoint.capture(sid, pid, m.id));

            const snapshot = await db.snapshotVersionOf(m.id);
            assert.ok(snapshot != null && snapshot.length > 0, "截断点非空");
            assert.ok(snapshot! >= rootMax, "截断点不早于根下最大版本");
            assert.equal(snapshot, await maxVersionUnderWorkplace(db, pid, sid), "截断点等于根下最大版本");
            assert.notEqual(snapshot, metaVersion, "会话 meta 的版本不计入截断点");

            const workplaceRows = await revisionsUnderWorkplace(db, pid, sid);
            assert.deepEqual(
                workplaceRows.map((row) => row.path).sort(),
                [keepPath, tmpPath].sort(),
                "capture 只为 workplace 根下文件记版本（tmp 在内）",
            );
            const metaRows = await revisionsOf(db, metaPath);
            assert.equal(metaRows.length, 1, "capture 不往 meta 路径补版本");
            assert.equal(metaRows[0]?.source, "user");
            assert.equal(metaRows[0]?.version, metaVersion);
        } finally {
            await db.conn.close();
        }
    });

    it("快照前最后一步是删文件时，截断点就是那个删除版本号且回滚不复活文件", async () => {
        const db = await openCheckpointDb();
        try {
            const { pid, sid } = await createSession(db, "cap-del");
            const root = wpRoot(pid, sid);
            const keepPath = `${root}/keep.md`;
            const tempPath = `${root}/temp.md`;

            await db.writeWorkplaceFile(pid, sid, "keep.md", "keep");
            await db.writeWorkplaceFile(pid, sid, "temp.md", "bye");
            const m0 = await db.appendMessage(sid, "user", "before-delete");
            unwrap(await db.messageCheckpoint.capture(sid, pid, m0.id));

            unwrap(await db.vfs.rm(tempPath));
            const deletedRow = (await revisionsOf(db, tempPath)).at(-1);
            assert.equal(deletedRow?.status, "deleted");
            assert.ok(deletedRow != null && deletedRow.version > (await db.snapshotVersionOf(m0.id))!, "夹具前置：删除版本晚于上一快照");

            const m1 = await db.appendMessage(sid, "user", "after-delete");
            unwrap(await db.messageCheckpoint.capture(sid, pid, m1.id));

            const snapshot = await db.snapshotVersionOf(m1.id);
            assert.equal(snapshot, deletedRow.version, "快照前最后一步是删文件，截断点必须正好是删除版本号");
            assert.equal(snapshot, await maxVersionUnderWorkplace(db, pid, sid));
            assert.ok((await revisionsOf(db, keepPath)).length > 0);

            // 删除之后又写了一版同名文件，回滚到删除时刻的快照，文件不应借更早版本复活。
            await db.writeWorkplaceFile(pid, sid, "temp.md", "again");
            unwrap(await db.sessionFs.rollbackTo(m1.id));
            assert.equal((await db.vfs.read(tempPath)).ok, false, "回滚到删除版本快照后文件保持不存在");
            assert.equal(unwrap(await db.vfs.read(keepPath)).content, "keep");
        } finally {
            await db.conn.close();
        }
    });

    it("从未有版本的工作区写入 '' 截断点，从消息表读回来仍是空串", async () => {
        const db = await openCheckpointDb();
        try {
            const { pid, sid } = await createSession(db, "cap-empty");
            const m = await db.appendMessage(sid, "user", "nothing-yet");
            assert.equal(unwrap(await db.messages.queryById(m.id))?.snapshotVersion ?? null, null, "拍快照前没有截断点");

            unwrap(await db.messageCheckpoint.capture(sid, pid, m.id));

            assert.equal(await db.snapshotVersionOf(m.id), "", "SQL 层写入空串");
            const readBack = unwrap(await db.messages.queryById(m.id));
            assert.ok(readBack != null);
            assert.equal(readBack.snapshotVersion, "", "消息模型读回空串不丢（不是 null）");
        } finally {
            await db.conn.close();
        }
    });

    it("连续 capture 同内容复用已有版本，只有新增/改动文件才补录", async () => {
        const db = await openCheckpointDb();
        try {
            const { pid, sid } = await createSession(db, "cap-reuse");
            const root = wpRoot(pid, sid);
            const aPath = `${root}/a.md`;

            await db.writeWorkplaceFile(pid, sid, "a.md", "same");
            const m1 = await db.appendMessage(sid, "user", "one");
            unwrap(await db.messageCheckpoint.capture(sid, pid, m1.id));
            const afterFirst = await revisionsOf(db, aPath);
            assert.equal(afterFirst.length, 1);
            assert.equal(await db.snapshotVersionOf(m1.id), afterFirst[0]?.version);

            // 内容不变再 capture：复用版本，不新增行。
            const m2 = await db.appendMessage(sid, "user", "two");
            unwrap(await db.messageCheckpoint.capture(sid, pid, m2.id));
            assert.equal((await revisionsOf(db, aPath)).length, 1, "同内容复用版本");
            assert.equal(await db.snapshotVersionOf(m2.id), afterFirst[0]?.version, "截断点不变");

            // 新增文件后 capture：只为新文件补录版本，a.md 仍复用。
            await db.writeWorkplaceFile(pid, sid, "b.md", "b");
            const m3 = await db.appendMessage(sid, "user", "three");
            unwrap(await db.messageCheckpoint.capture(sid, pid, m3.id));
            const aAfter = await revisionsOf(db, aPath);
            assert.equal(aAfter.length, 1, "a.md 版本未变");
            assert.equal(aAfter[0]?.version, afterFirst[0]?.version);
            const bAfter = await revisionsOf(db, `${root}/b.md`);
            assert.equal(bAfter.length, 1, "b.md 补录一版");
            assert.equal(await db.snapshotVersionOf(m3.id), bAfter[0]?.version);
        } finally {
            await db.conn.close();
        }
    });
});

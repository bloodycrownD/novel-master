/**
 * 回滚后的版本表与 head 行为（快照截断点模型）：
 *  - 回滚不 append 新版本行——它只删掉截断点之后的版本，并把条目 head / 内容指回剩下的最新版本；
 *  - 同内容写入 / 同内容 capture 不产生冗余版本行（普通 write 不记版本，capture 复用已有版本）。
 *
 * @module test/message/restore-path-reset-head
 */

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { openCheckpointDb, checkpointTestId, type CheckpointDb } from "../helpers/checkpoint-db.js";
import { unwrap } from "../helpers/result-unwrap.js";

let db: CheckpointDb;

before(async () => {
    db = await openCheckpointDb();
});

after(async () => {
    await db.conn.close();
});

async function revisionsOf(path: string) {
    return unwrap(await db.revisionRepo.queryByParams({ path }));
}

describe("restore path / reset head semantics（快照截断点）", () => {
    it("回滚不新增版本行，只删掉截断点之后的版本并恢复内容", async () => {
        const pid = checkpointTestId("w1-p");
        const sid = checkpointTestId("w1-s");
        await db.createProject(pid);
        await db.createSession(pid, sid);
        const path = `/projects/${pid}/sessions/${sid}/workplace/file.md`;

        unwrap(await db.vfs.write(path, "v1"));
        const [v1] = unwrap(await db.versions.record([path], "user", "valid"));
        assert.ok(v1 != null);
        const msg = await db.appendMessage(sid, "user", "checkpoint");
        unwrap(await db.messageCheckpoint.capture(sid, pid, msg.id));
        assert.equal(await db.snapshotVersionOf(msg.id), v1);

        unwrap(await db.vfs.write(path, "v2"));
        unwrap(await db.versions.record([path], "user", "valid"));
        unwrap(await db.vfs.write(path, "v3"));
        unwrap(await db.versions.record([path], "user", "valid"));
        const before = await revisionsOf(path);
        assert.equal(before.length, 3, "夹具前置：截断点之后还有两版");

        unwrap(await db.sessionFs.rollbackTo(msg.id));

        const after = await revisionsOf(path);
        assert.deepEqual(after.map((row) => row.version), [v1], "回滚只保留截断点之前（含）的版本，没有新增行");
        assert.equal(unwrap(await db.entryRepo.queryByPath(path))?.version, v1, "条目 head 回到截断点版本");
        assert.equal(unwrap(await db.vfs.read(path)).content, "v1", "内容回到截断点版本");
    });

    it("同内容写入 / capture 不产生冗余版本行", async () => {
        const pid = checkpointTestId("w2-p");
        const sid = checkpointTestId("w2-s");
        await db.createProject(pid);
        await db.createSession(pid, sid);
        const path = `/projects/${pid}/sessions/${sid}/workplace/short-circuit.md`;

        await db.writeWorkplaceFile(pid, sid, "short-circuit.md", "hello");
        assert.equal((await revisionsOf(path)).length, 0, "普通 write 不记版本");
        const msg1 = await db.appendMessage(sid, "user", "first");
        unwrap(await db.messageCheckpoint.capture(sid, pid, msg1.id));
        const rowsAfterFirst = await revisionsOf(path);
        assert.equal(rowsAfterFirst.length, 1);
        const version = rowsAfterFirst[0]!.version;
        assert.equal(await db.snapshotVersionOf(msg1.id), version);

        // 相同内容再写一次：write 不记版本，capture 复用已有版本。
        await db.writeWorkplaceFile(pid, sid, "short-circuit.md", "hello");
        assert.equal((await revisionsOf(path)).length, 1, "同文写入不新增版本行");
        const msg2 = await db.appendMessage(sid, "user", "second");
        unwrap(await db.messageCheckpoint.capture(sid, pid, msg2.id));
        assert.equal((await revisionsOf(path)).length, 1, "同内容 capture 复用版本行");
        assert.equal(await db.snapshotVersionOf(msg2.id), version);
        const read = unwrap(await db.vfs.read(path));
        assert.equal(read.version, version, "head 版本不推进");
        assert.equal(read.content, "hello");
    });
});

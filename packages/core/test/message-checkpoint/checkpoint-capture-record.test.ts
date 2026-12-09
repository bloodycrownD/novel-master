/**
 * capture 紧凑记录端到端（T-RB4 capture 面，spec §3.2 变更点 20）：
 * 同树去重（连续两条消息树相同只落一条 record）、workplace 子树收窄（meta 不进
 * payload、tmp 在覆盖内）、目录行不入 payload、head_version=0 文件行进 payload 记
 * (路径, 0)。
 *
 * 每个 it 独立开库：listAliveRecordHashes 是全表集合，共享库会跨用例污染计数。
 *
 * @module test/message-checkpoint/checkpoint-capture-record
 */

import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  openCheckpointDb, checkpointTestId  } from "../helpers/checkpoint-db.js";
import {  MessageCheckpointFactory  } from "../../src/api/factory/message-checkpoint/message-checkpoint-factory.js";
import {  SessionFiles  } from "../../src/internal/domain/manager/message-checkpoint/list-session-files.manager.js";

describe("capture 紧凑记录（T-RB4）", () => {
    it("同树去重：连续两条消息树相同 → 两条锚点指向同一条 record", async () => {
        const db = await openCheckpointDb();
        try {
            const pid = checkpointTestId("cap-dedup-p");
            const sid = checkpointTestId("cap-dedup-s");
            await db.createProject(pid);
            await db.createSession(pid, sid);
            await db.writeWorkplaceFile(pid, sid, "a.md", "alpha");
            await db.writeWorkplaceFile(pid, sid, "nested/b.md", "beta");

            const m1 = await db.appendMessage(sid, "assistant", "one");
            const m2 = await db.appendMessage(sid, "assistant", "two");
            const capture = MessageCheckpointFactory.create({ conn: db.conn });
            await capture.capture(sid, pid, m1.id);
            await capture.capture(sid, pid, m2.id);

            // 两条锚点都存在，树内容一致且为 workplace 相对路径
            const tree1 = await db.checkpointRepo.loadRecordTree(sid, m1.id);
            const tree2 = await db.checkpointRepo.loadRecordTree(sid, m2.id);
            assert.ok(tree1 != null && tree2 != null);
            assert.deepEqual([...tree1.entries()].sort(), [...tree2.entries()].sort());
            assert.deepEqual([...tree1.keys()].sort(), ["a.md", "nested/b.md"]);
            assert.ok(![...tree1.keys()].some((p) => p.startsWith("/")), "record 键应为 workplace 相对路径");

            // 同树只存一份 record：全表存活集合恰为 1 个 hash
            const alive = await db.checkpointRepo.listAliveRecordHashes();
            assert.equal(alive.size, 1, `同树两条消息应共享一条 record，实际 ${alive.size} 条`);
        } finally {
            await db.conn.close();
        }
    });

    it("workplace 收窄：会话 meta 文件不进 payload，workplace/tmp 在覆盖内", async () => {
        const db = await openCheckpointDb();
        try {
            const pid = checkpointTestId("cap-scope-p");
            const sid = checkpointTestId("cap-scope-s");
            await db.createProject(pid);
            await db.createSession(pid, sid);
            await db.writeWorkplaceFile(pid, sid, "story.md", "story");
            await db.writeWorkplaceFile(pid, sid, "tmp/overflow-1.md", "overflow");
            // 会话 meta 子树（新模型下存在；capture 不得覆盖它）
            const metaWrite = await db.vfs.write(`/projects/${pid}/sessions/${sid}/meta/notes.md`, "meta-note");
            if (!metaWrite.ok) throw metaWrite.error;

            const m = await db.appendMessage(sid, "assistant", "cap");
            await MessageCheckpointFactory.create({ conn: db.conn }).capture(sid, pid, m.id);

            const tree = await db.checkpointRepo.loadRecordTree(sid, m.id);
            assert.ok(tree != null);
            assert.deepEqual([...tree.keys()].sort(), ["story.md", "tmp/overflow-1.md"], "meta 文件不得进 payload，tmp 文件必须在覆盖内");
        } finally {
            await db.conn.close();
        }
    });

    it("目录行不入 payload：建空目录不改变树状态（不新增 record）", async () => {
        const db = await openCheckpointDb();
        try {
            const pid = checkpointTestId("cap-dir-p");
            const sid = checkpointTestId("cap-dir-s");
            await db.createProject(pid);
            await db.createSession(pid, sid);
            await db.writeWorkplaceFile(pid, sid, "a.md", "alpha");

            const capture = MessageCheckpointFactory.create({ conn: db.conn });
            const m1 = await db.appendMessage(sid, "assistant", "before");
            await capture.capture(sid, pid, m1.id);
            assert.equal((await db.checkpointRepo.listAliveRecordHashes()).size, 1);

            // 建空目录再 capture：目录不是文件树状态的一部分 → 同树去重仍是一条
            await db.mkdirWorkplaceDir(pid, sid, "empty-dir");
            const m2 = await db.appendMessage(sid, "assistant", "after-mkdir");
            await capture.capture(sid, pid, m2.id);
            assert.equal((await db.checkpointRepo.listAliveRecordHashes()).size, 1, "建空目录不得改变树状态（目录行不入 payload）");
            assert.ok(await db.checkpointRepo.hasCheckpoint(sid, m2.id), "建空目录后的消息仍应有锚点");

            // 目录里放文件后再 capture：树状态真正变化 → 新 record
            await db.writeWorkplaceFile(pid, sid, "empty-dir/f.md", "content");
            const m3 = await db.appendMessage(sid, "assistant", "after-file");
            await capture.capture(sid, pid, m3.id);
            assert.equal((await db.checkpointRepo.listAliveRecordHashes()).size, 2, "目录内新增文件应改变树状态");
        } finally {
            await db.conn.close();
        }
    });

    it("head_version=0 的文件行进 payload 记 (路径, 0)（S-4 夹具）", async () => {
        const db = await openCheckpointDb();
        try {
            const pid = checkpointTestId("cap-zero-p");
            const sid = checkpointTestId("cap-zero-s");
            await db.createProject(pid);
            await db.createSession(pid, sid);
            // 直接插一个无任何版本行的文件 entry（head_version=0，无 revision 行）
            const seeded = await db.entryRepo.insertAtVersion(SessionFiles.workplacePath(pid, sid, "no-version.md"), "orphan-content", 0);
            if (!seeded.ok) throw seeded.error;

            const m = await db.appendMessage(sid, "assistant", "zero");
            await MessageCheckpointFactory.create({ conn: db.conn }).capture(sid, pid, m.id);

            const tree = await db.checkpointRepo.loadRecordTree(sid, m.id);
            assert.ok(tree != null);
            assert.equal(tree.get("no-version.md"), 0, "0 号文件行应进 payload 且记版本号 0");
        } finally {
            await db.conn.close();
        }
    });

    it("空树不建点：workplace 无文件时 capture 不落锚点", async () => {
        const db = await openCheckpointDb();
        try {
            const pid = checkpointTestId("cap-empty-p");
            const sid = checkpointTestId("cap-empty-s");
            await db.createProject(pid);
            await db.createSession(pid, sid);
            const m = await db.appendMessage(sid, "assistant", "nothing");
            await MessageCheckpointFactory.create({ conn: db.conn }).capture(sid, pid, m.id);
            assert.equal(await db.checkpointRepo.hasCheckpoint(sid, m.id), false);
            assert.equal((await db.checkpointRepo.listAliveRecordHashes()).size, 0);
        } finally {
            await db.conn.close();
        }
    });

    it("版本号推进后 capture 记录新号（全局发号联动）且异树异 record", async () => {
        const db = await openCheckpointDb();
        try {
            const pid = checkpointTestId("cap-ver-p");
            const sid = checkpointTestId("cap-ver-s");
            await db.createProject(pid);
            await db.createSession(pid, sid);
            await db.writeWorkplaceFile(pid, sid, "evolve.md", "v1");

            const capture = MessageCheckpointFactory.create({ conn: db.conn });
            const m1 = await db.appendMessage(sid, "assistant", "first");
            await capture.capture(sid, pid, m1.id);
            const tree1 = await db.checkpointRepo.loadRecordTree(sid, m1.id);
            assert.ok(tree1 != null);

            await db.writeWorkplaceFile(pid, sid, "evolve.md", "v2");
            const m2 = await db.appendMessage(sid, "assistant", "second");
            await capture.capture(sid, pid, m2.id);
            const tree2 = await db.checkpointRepo.loadRecordTree(sid, m2.id);
            assert.ok(tree2 != null);
            assert.ok(tree2.get("evolve.md")! > tree1.get("evolve.md")!, "第二次写入应推进全局版本号");
            assert.equal((await db.checkpointRepo.listAliveRecordHashes()).size, 2);
        } finally {
            await db.conn.close();
        }
    });
});

/**
 * fork/copy 锚点播种（变更点 25）：`ForkCopySeeder.seedMessages` 在复制树后为
 * 全部消息播种**同一条 record**（所有消息共享同一棵树；payload 引用 prepareTarget
 * 全局发号的目标会话新号），workplace 子树收窄——meta 不进 record。
 *
 * @module test/message-checkpoint/checkpoint-seed-record
 */

import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  openCheckpointDb, checkpointTestId  } from "../helpers/checkpoint-db.js";
import {  outcomeOf  } from "../helpers/result-unwrap.js";
import {  getInternalRow  } from "../helpers/fresh-core.js";
import {  ForkCopySeeder  } from "../../src/internal/domain/manager/chat/fork-copy-seeder.manager.js";
import {  SessionFiles  } from "../../src/internal/domain/manager/message-checkpoint/list-session-files.manager.js";
import {  VfsTreeCopyManager  } from "../../src/internal/domain/manager/vfs/vfs-tree-copy.manager.js";
import { Transactional } from "../../src/internal/infra/tdbc/transactional.js";

describe("fork/copy 同 record 播种（变更点 25）", () => {
    it("seedMessages：全部消息锚点指向同一条 record，payload 为 workplace 相对路径", async () => {
        const db = await openCheckpointDb();
        // 事务写法定稿（对象装配「事务入口」）：seedMessages/prepareTarget 只能在别人的
        // execute 回调里调（参数是事务取件口）——经内部行 repos 开事务，seeder 零参现造。
        const repos = getInternalRow("repos");
        const seeder = new ForkCopySeeder();
        try {
            const pid = checkpointTestId("seed-p");
            const srcSid = checkpointTestId("seed-src");
            const tgtSid = checkpointTestId("seed-tgt");
            await db.createProject(pid);
            await db.createSession(pid, srcSid);
            await db.createSession(pid, tgtSid);

            // 目标会话树（真实链里由 prepareTarget 复制 + 全局发号播种；这里直接写目标树）
            await db.writeWorkplaceFile(pid, tgtSid, "story/a.md", "alpha");
            await db.writeWorkplaceFile(pid, tgtSid, "story/b.md", "beta");
            // 目标会话 meta 文件（不得进 record）
            const metaWrite = await db.vfs.write(`/projects/${pid}/sessions/${tgtSid}/meta/m.md`, "meta");
            if (!metaWrite.ok) throw metaWrite.error;

            // seedMessages 的契约是「已落到目标会话 id 的消息全文」由它自己 batchInsert——
            // 这里直接构造未落库的消息行（seq 从 1 起，目标会话全新）。
            const messages = ["m1", "m2", "m3"].map((text, i) => ({
                id: `seed-msg-${i + 1}`,
                sessionId: tgtSid,
                seq: i + 1,
                role: i === 0 ? "user" : "assistant",
                content: { blocks: [{ type: "text" as const, text }] },
                provider: null,
                modelName: null,
                providerId: null,
                raw: null,
                createdAtMs: Date.now(),
                hidden: false,
            }));

            const result = await Transactional.execute(async (tx) => seeder.seedMessages(tx, { projectId: pid, targetSessionId: tgtSid, messages }));
            if (result.kind === "failed") throw result.error;

            // 全部锚点存在且共享一条 record
            for (const m of messages) {
                assert.ok(await db.checkpointRepo.hasCheckpoint(tgtSid, m.id), `消息 ${m.id} 应有播种锚点`);
            }
            assert.equal((await db.checkpointRepo.listAliveRecordHashes()).size, 1, "全部锚点应指向同一条 record");

            const tree = await db.checkpointRepo.loadRecordTree(tgtSid, messages[0]!.id);
            assert.ok(tree != null);
            assert.deepEqual([...tree.keys()].sort(), ["story/a.md", "story/b.md"], "record 应为 workplace 相对路径且不含 meta");
            // payload 引用的版本号是目标树当前 head（真实链中为 prepareTarget 播种的新全局号）
            const root = SessionFiles.workplaceRoot(pid, tgtSid);
            const heads = await db.entryRepo.listFileHeadsUnderPrefix(root);
            for (const head of heads) {
                assert.equal(tree!.get(head.path.slice(root.length + 1)), head.headVersion);
            }
        } finally {
            await db.conn.close();
        }
    });

    it("目标树为空时不播种锚点（与 capture 空树不建点同口径）", async () => {
        const db = await openCheckpointDb();
        const repos = getInternalRow("repos");
        const seeder = new ForkCopySeeder();
        try {
            const pid = checkpointTestId("seed-empty-p");
            const tgtSid = checkpointTestId("seed-empty-s");
            await db.createProject(pid);
            await db.createSession(pid, tgtSid);
            const messages = [{
                id: "seed-empty-msg-1",
                sessionId: tgtSid,
                seq: 1,
                role: "user",
                content: { blocks: [{ type: "text" as const, text: "m1" }] },
                provider: null,
                modelName: null,
                providerId: null,
                raw: null,
                createdAtMs: Date.now(),
                hidden: false,
            }];

            const result = await Transactional.execute(async (tx) => seeder.seedMessages(tx, { projectId: pid, targetSessionId: tgtSid, messages }));
            if (result.kind === "failed") throw result.error;
            assert.equal(await db.checkpointRepo.hasAnyCheckpointForSession(tgtSid), false);
        } finally {
            await db.conn.close();
        }
    });

    it("prepareTarget 播种收窄 workplace 子树：目标 meta 不播种 revision 行（变更点 25）", async () => {
        const db = await openCheckpointDb();
        const repos = getInternalRow("repos");
        const seeder = new ForkCopySeeder();
        try {
            const pid = checkpointTestId("seed-meta-p");
            const srcSid = checkpointTestId("seed-meta-src");
            const tgtSid = checkpointTestId("seed-meta-tgt");
            await db.createProject(pid);
            await db.createSession(pid, srcSid);
            await db.createSession(pid, tgtSid);
            await db.writeWorkplaceFile(pid, srcSid, "story/a.md", "body");
            const srcMetaPath = `/projects/${pid}/sessions/${srcSid}/meta/secret.md`;
            const metaWrite = await db.vfs.write(srcMetaPath, "meta-body");
            if (!metaWrite.ok) throw metaWrite.error;

            // fork 链 VFS 段直调（copyTree 的 workplace 前缀接线由 fork-copy-parity
            // T-F2 端到端锁定；本用例锁 prepareTarget 内部的验 blob / seedUnderPrefix
            // 前缀收窄——meta 不播种 revision 行）。
            const copied = await Transactional.execute(async (tx) => new VfsTreeCopyManager().copyTreeInTransaction(tx, { from: { pathPrefix: SessionFiles.workplaceRoot(pid, srcSid) }, to: { pathPrefix: SessionFiles.workplaceRoot(pid, tgtSid) } }));
            if (copied.kind !== "completed") throw copied.kind === "failed" ? copied.error : new Error("cancelled");
            await Transactional.execute(async (tx) => outcomeOf(await seeder.prepareTarget(tx, { projectId: pid, sourceSessionId: srcSid, targetSessionId: tgtSid })));

            const forkMetaPath = `/projects/${pid}/sessions/${tgtSid}/meta/secret.md`;
            const forkMetaEntry = await db.entryRepo.findByPath(forkMetaPath);
            if (!forkMetaEntry.ok) throw forkMetaEntry.error;
            assert.equal(forkMetaEntry.value, null, "目标 meta 文件行不得被复制");
            const metaRevs = await db.conn.query<{ n: number }>(
                `SELECT COUNT(*) AS n FROM vfs_revision WHERE path = ? OR (path >= ? AND path < ?)`,
                [forkMetaPath, `${forkMetaPath}/`, `${forkMetaPath}0`],
            );
            assert.equal(Number(metaRevs[0]!.n), 0, "目标 meta 前缀下不得有播种的 revision 行");

            // 正向：workplace 文件照常播种全局号 revision（防 prepareTarget 提前失败的假绿）
            const tgtWorkplacePath = SessionFiles.workplacePath(pid, tgtSid, "story/a.md");
            const seededRevs = await db.conn.query<{ n: number }>(`SELECT COUNT(*) AS n FROM vfs_revision WHERE path = ?`, [tgtWorkplacePath]);
            assert.equal(Number(seededRevs[0]!.n), 1, "目标 workplace 文件须恰好播种一条 revision 行");

            // seedMessages 的 record 仍不含 meta
            const messages = [{
                id: "seed-meta-msg-1",
                sessionId: tgtSid,
                seq: 1,
                role: "user",
                content: { blocks: [{ type: "text" as const, text: "m1" }] },
                provider: null,
                modelName: null,
                providerId: null,
                raw: null,
                createdAtMs: Date.now(),
                hidden: false,
            }];
            const result = await Transactional.execute(async (tx) => seeder.seedMessages(tx, { projectId: pid, targetSessionId: tgtSid, messages }));
            if (result.kind === "failed") throw result.error;
            const tree = await db.checkpointRepo.loadRecordTree(tgtSid, messages[0]!.id);
            assert.ok(tree != null);
            assert.deepEqual([...tree.keys()], ["story/a.md"], "record 只含 workplace 相对路径，不含 meta");
        } finally {
            await db.conn.close();
        }
    });

    it("prepareTarget 后目标会话根与 workplace 根是真实目录行（fork/copy 链补行，spec §3.1）", async () => {
        const db = await openCheckpointDb();
        const repos = getInternalRow("repos");
        const seeder = new ForkCopySeeder();
        try {
            const pid = checkpointTestId("seed-dir-p");
            const srcSid = checkpointTestId("seed-dir-src");
            const tgtSid = checkpointTestId("seed-dir-tgt");
            await db.createProject(pid);
            await db.createSession(pid, srcSid);
            await db.writeWorkplaceFile(pid, srcSid, "story/a.md", "body");

            const copied = await Transactional.execute(async (tx) => new VfsTreeCopyManager().copyTreeInTransaction(tx, { from: { pathPrefix: SessionFiles.workplaceRoot(pid, srcSid) }, to: { pathPrefix: SessionFiles.workplaceRoot(pid, tgtSid) } }));
            if (copied.kind !== "completed") throw copied.kind === "failed" ? copied.error : new Error("cancelled");
            await Transactional.execute(async (tx) => outcomeOf(await seeder.prepareTarget(tx, { projectId: pid, sourceSessionId: srcSid, targetSessionId: tgtSid })));

            // copyTree 的目录段跳过源根自身（relative 为空），目标会话根与 workplace 根
            // 行只能由 prepareTarget 的 ensureDir 补——漏补则无行且无子项的 list 报
            // VFS_NOT_FOUND，fork 后逐级导航断链。
            const sessionRoot = `/projects/${pid}/sessions/${tgtSid}`;
            for (const [name, path] of [["会话根", sessionRoot], ["workplace 根", SessionFiles.workplaceRoot(pid, tgtSid)]] as const) {
                const row = await db.entryRepo.findByPath(path);
                if (!row.ok) throw row.error;
                assert.ok(row.value != null, `目标${name} ${path} 必须有目录行`);
                assert.equal(row.value.entryKind, "directory");
            }
        } finally {
            await db.conn.close();
        }
    });
});

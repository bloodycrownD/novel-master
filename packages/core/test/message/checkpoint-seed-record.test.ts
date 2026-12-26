/**
 * copy/fork 锚点按消息搬运：来源锚点随复制搬到副本的对应消息上，record 里的
 * 版本号换成副本新发号（payload 仍为 workplace 相对路径，meta 不进 record）。
 *
 * 来源同树多条锚点共享同一条 record（payload 的 SHA-256 相同即同哈希行），
 * 副本侧同理；来源没有锚点时副本也不产生锚点。
 *
 * copy 端到端走 sessionManager.copy（事务内 SQL 整段搬运），fork 侧由
 * fork-copy-parity 承载；测试边界用 unwrap 解包。
 *
 * @module test/message/checkpoint-seed-record
 */

import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  openCheckpointDb, checkpointTestId, loadRecordTree, hasCheckpoint  } from "../helpers/checkpoint-db.js";
import {  unwrap  } from "../helpers/result-unwrap.js";
import {  getInternalRow  } from "../helpers/fresh-core.js";
import {  SessionFilesManager  } from "../../src/internal/domain/manager/message/session-files.manager.js";

describe("copy/fork 锚点按消息搬运（来源锚点 → 副本对应消息）", () => {
    it("copy：同树多条锚点搬到副本对应消息且仍共享同一条 record，版本号为副本新号、payload 为 workplace 相对路径", async () => {
        const db = await openCheckpointDb();
        try {
            const pid = checkpointTestId("seed-p");
            const srcSid = checkpointTestId("seed-src");
            await db.createProject(pid);
            await db.createSession(pid, srcSid);

            await db.writeWorkplaceFile(pid, srcSid, "story/a.md", "alpha");
            await db.writeWorkplaceFile(pid, srcSid, "story/b.md", "beta");
            const m1 = await db.appendMessage(srcSid, "user", "m1");
            await db.messageCheckpoint.capture(srcSid, pid, m1.id);
            const m2 = await db.appendMessage(srcSid, "assistant", "m2");
            await db.messageCheckpoint.capture(srcSid, pid, m2.id);

            const copy = unwrap(await getInternalRow("sessionManager").copy(srcSid));
            const copyMsgs = unwrap(await db.messages.queryByParams({ sessionId: copy.id }));
            assert.equal(copyMsgs.length, 2, "消息按会话整段搬运");

            // 副本锚点挂在搬运后的对应消息上，且全部共享同一条 record。
            for (const m of copyMsgs) {
                assert.ok(await hasCheckpoint(db.checkpointRepo, copy.id, m.id), `消息 ${m.id} 应有搬运来的锚点`);
            }
            const copyHashes = new Set((unwrap(await db.checkpointRepo.queryByParams({ sessionId: copy.id }))).map((a) => a.recordHash));
            assert.equal(copyHashes.size, 1, "副本锚点应共享同一条 record");

            // record 只含 workplace 相对路径（不含 meta），版本号是目标树当前 head（副本新发号）。
            const tree = await loadRecordTree(db.checkpointRepo, copy.id, copyMsgs[0]!.id);
            assert.ok(tree != null);
            assert.deepEqual([...tree.keys()].sort(), ["story/a.md", "story/b.md"], "record 应为 workplace 相对路径");
            const root = SessionFilesManager.workplaceRoot(pid, copy.id);
            const heads = unwrap(await db.entryRepo.queryByPrefix(root, "file"));
            for (const head of heads) {
                assert.equal(tree!.get(head.path.slice(root.length + 1)), head.version);
            }
        } finally {
            await db.conn.close();
        }
    });

    it("来源没有锚点时 copy 不产生锚点（与 capture 空树不建点同口径）", async () => {
        const db = await openCheckpointDb();
        try {
            const pid = checkpointTestId("seed-empty-p");
            const srcSid = checkpointTestId("seed-empty-s");
            await db.createProject(pid);
            await db.createSession(pid, srcSid);
            await db.appendMessage(srcSid, "user", "m1");

            const copy = unwrap(await getInternalRow("sessionManager").copy(srcSid));
            assert.equal((unwrap(await db.checkpointRepo.queryByParams({ sessionId: copy.id }))).length, 0);
        } finally {
            await db.conn.close();
        }
    });

    it("copy 收窄 workplace 子树：目标 meta 不复制、无 revision 行，record 不含 meta", async () => {
        const db = await openCheckpointDb();
        try {
            const pid = checkpointTestId("seed-meta-p");
            const srcSid = checkpointTestId("seed-meta-src");
            await db.createProject(pid);
            await db.createSession(pid, srcSid);
            await db.writeWorkplaceFile(pid, srcSid, "story/a.md", "body");
            const m1 = await db.appendMessage(srcSid, "assistant", "a1");
            await db.messageCheckpoint.capture(srcSid, pid, m1.id);
            const srcMetaPath = `/projects/${pid}/sessions/${srcSid}/meta/secret.md`;
            const metaWrite = await db.vfs.write(srcMetaPath, "meta-body");
            if (!metaWrite.ok) throw metaWrite.error;

            const copy = unwrap(await getInternalRow("sessionManager").copy(srcSid));

            const copyMetaPath = `/projects/${pid}/sessions/${copy.id}/meta/secret.md`;
            const copyMetaEntry = await db.entryRepo.queryByPath(copyMetaPath);
            if (!copyMetaEntry.ok) throw copyMetaEntry.error;
            assert.equal(copyMetaEntry.value, null, "目标 meta 文件行不得被复制");
            assert.ok(unwrap(await db.entryRepo.queryByPath(srcMetaPath)) != null, "源会话 meta 文件行不受影响");
            const metaRevs = await db.conn.query<{ n: number }>(
                `SELECT COUNT(*) AS n FROM vfs_revision WHERE path = ? OR (path >= ? AND path < ?)`,
                [copyMetaPath, `${copyMetaPath}/`, `${copyMetaPath}0`],
            );
            assert.equal(Number(metaRevs[0]!.n), 0, "目标 meta 前缀下不得有 revision 行");

            // 副本锚点的 record 仍不含 meta
            const copyMsgs = unwrap(await db.messages.queryByParams({ sessionId: copy.id }));
            const tree = await loadRecordTree(db.checkpointRepo, copy.id, copyMsgs[0]!.id);
            assert.ok(tree != null);
            assert.deepEqual([...tree.keys()], ["story/a.md"], "record 只含 workplace 相对路径，不含 meta");
        } finally {
            await db.conn.close();
        }
    });

    it("copy 后目标会话根与 workplace 根是真实目录行（fork/copy 链补行，spec §3.1）", async () => {
        const db = await openCheckpointDb();
        try {
            const pid = checkpointTestId("seed-dir-p");
            const srcSid = checkpointTestId("seed-dir-src");
            await db.createProject(pid);
            await db.createSession(pid, srcSid);
            await db.writeWorkplaceFile(pid, srcSid, "story/a.md", "body");

            const copy = unwrap(await getInternalRow("sessionManager").copy(srcSid));

            // copyTree 的目录段跳过源根自身（relative 为空），目标会话根与 workplace 根
            // 行由 copy 链的 ensureDir 补——漏补则无行且无子项的 list 报 VFS_NOT_FOUND，
            // copy 后逐级导航断链。
            const sessionRoot = `/projects/${pid}/sessions/${copy.id}`;
            for (const [name, path] of [["会话根", sessionRoot], ["workplace 根", SessionFilesManager.workplaceRoot(pid, copy.id)]] as const) {
                const row = await db.entryRepo.queryByPath(path);
                if (!row.ok) throw row.error;
                assert.ok(row.value != null, `目标${name} ${path} 必须有目录行`);
                assert.equal(row.value.entryKind, "directory");
            }
        } finally {
            await db.conn.close();
        }
    });
});

/**
 * F1 fork/copy 规则与活树快照 parity（T-F1…T-F6）。
 *
 * 统一路径 + 全局发号形态：
 * - `vfs_entry` 按全局唯一 `path` 寻址；fork 目标树在 `/projects/{pid}/sessions/{fork}/workplace`
 * - `vfs_revision` 按 `(path, version)` 寻址（全局发号，变更点 19）；fork 时来源版本行
 *   按前缀整段搬运并全局换发新号，`content_hash` 复用源 blob，head_version 按映射回填
 * - 检查点按消息搬运：来源锚点搬到副本对应消息，record 版本号换成副本新号，meta 不进 record
 */

import {  unwrap  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  after, before, describe, it  } from "node:test";
import {  openCheckpointDb, checkpointTestId, type CheckpointDb  } from "../helpers/checkpoint-db.js";
import {  SessionFilesManager  } from "../../src/internal/domain/manager/message/session-files.manager.js";
import { TdbcTemplate } from "../../src/internal/infra/tdbc/logic/tdbc-template.js";
import {  SqliteVfsRevisionRepository  } from "../../src/internal/domain/repository/vfs/impl/sqlite-vfs-revision.repository.js";
import {  SqliteMessageCheckpointRepository  } from "../../src/internal/domain/repository/message/impl/sqlite-message-checkpoint.repository.js";
import {  CheckpointPayload  } from "../../src/internal/domain/component/message/checkpoint-payload-codec.js";

/**
 * 记录树读取：旧 checkpoints.loadRecordTree 读口已收进条件查询（锚点 queryByParams +
 * 记录行 queryRecordsByParams），组装逻辑与 message-checkpoint.manager 的私有实现同形态。
 */
async function loadRecordTree(
    repo: SqliteMessageCheckpointRepository,
    sessionId: string,
    messageId: string,
): Promise<Map<string, number> | null> {
    const anchors = unwrap(await repo.queryByParams({ sessionId, messageIds: [messageId] }));
    if (anchors.length === 0) return null;
    const recordHash = anchors[0]!.recordHash;
    const records = unwrap(await repo.queryRecordsByParams({ recordHashes: [recordHash] }));
    assert.equal(records.length, 1, `checkpoint_record 缺失锚点引用的行: ${recordHash}`);
    const tree = new Map<string, number>();
    for (const entry of CheckpointPayload.decode(records[0]!.payload)) {
        tree.set(entry.path, entry.version);
    }
    return tree;
}

let db: CheckpointDb;

before(async () => {
    db = await openCheckpointDb();
});

after(async () => {
    await db.conn.close();
});

describe("fork/copy parity (F1)", () => {
    it("T-F1 / T-FK1: fork 后目标 revision 可读；源/目标共享同一 content_hash/blob；锚点按消息搬到副本对应消息", async () => {
        const pid = checkpointTestId("fork-p");
        const sid = checkpointTestId("fork-src");
        await db.createProject(pid);
        await db.createSession(pid, sid);
        const saved = unwrap(await db.vfs.save(SessionFilesManager.workplacePath(pid, sid, "note.md"), "fork-body"));
        const m1 = await db.appendMessage(sid, "user", "1");
        await db.messageCheckpoint.capture(sid, pid, m1.id);
        const m2 = await db.appendMessage(sid, "assistant", "2");

        const srcPath = SessionFilesManager.workplacePath(pid, sid, "note.md");
        const entries = db.entryRepo;
        const sourceHash = unwrap(await entries.queryByPath(srcPath))?.contentHash ?? null;
        assert.ok(sourceHash, "源 entry 须有 content_hash");

        const forked = unwrap(await db.messages.fork(sid, m2.id));
        const forkedMsgs = unwrap(await db.messages.queryByParams({ sessionId: forked.id }));
        assert.equal(forkedMsgs.length, 2);

        const forkPath = SessionFilesManager.workplacePath(pid, forked.id, "note.md");
        const targetEntry = unwrap(await entries.queryByPath(forkPath));
        assert.ok(targetEntry != null);

        const live = unwrap(await db.vfs.read(forkPath));
        const revisions = new SqliteVfsRevisionRepository(new TdbcTemplate(db.conn));
        const rev = unwrap(await revisions.queryByParams({ path: forkPath, version: live.version }))[0] ?? null;
        assert.ok(rev, "须存在带 content 的 vfs_revision（来源版本行随 fork 搬运），不得靠 backfill");
        assert.equal(rev.status, "active");
        // 版本行只留指针，正文按 content_hash 从内容池读。
        assert.equal(unwrap(await db.contentStore.queryByHashes([rev.contentHash!])).get(rev.contentHash!), "fork-body");
        assert.notEqual(live.version, saved.version[0]!, "副本版本号是 fork 时换发的新全局号，不与来源同号");

        const targetEntryHash = await db.conn.query<{ content_hash: string | null }>(
            `SELECT content_hash FROM vfs_entry WHERE path = ?`,
            [forkPath],
        );
        const targetRevHash = await db.conn.query<{ content_hash: string | null }>(
            `SELECT content_hash FROM vfs_revision WHERE path = ? AND version = ?`,
            [forkPath, live.version],
        );
        assert.equal(targetEntryHash[0]?.content_hash, sourceHash);
        assert.equal(targetRevHash[0]?.content_hash, sourceHash);

        const blobCount = await db.conn.query<{ n: number }>(
            `SELECT COUNT(*) AS n FROM vfs_content_blob WHERE content_hash = ?`,
            [sourceHash],
        );
        assert.equal(Number(blobCount[0]!.n), 1, "源/目标须共享同一 blob 行");

        // 检查点按消息搬运：来源锚点（m1 的 capture）搬到副本对应消息，record 引用目标树新号；
        // 来源无锚点的消息（m2）在副本同样无锚点。
        const checkpoints = db.checkpointRepo;
        const forkedAnchorMsg = forkedMsgs.find((msg) => msg.seq === m1.seq)!;
        const tree = await loadRecordTree(checkpoints, forked.id, forkedAnchorMsg.id);
        assert.ok(tree, `来源锚点应搬到副本对应消息 ${forkedAnchorMsg.id}`);
        assert.equal(tree.get("note.md"), live.version);
        const forkedPlainMsg = forkedMsgs.find((msg) => msg.seq === m2.seq)!;
        assert.equal(await loadRecordTree(checkpoints, forked.id, forkedPlainMsg.id), null, "来源无锚点的消息副本也无锚点");
        // 源消息 id 未参与
        assert.notEqual(forkedMsgs[0]!.id, m2.id);
    });

    it("T-F2: fork 只复制 workplace 子树——源会话 meta 不复制、meta 版本行不搬、不进 record", async () => {
        const pid = checkpointTestId("fork-meta-p");
        const sid = checkpointTestId("fork-meta-src");
        await db.createProject(pid);
        await db.createSession(pid, sid);
        unwrap(await db.vfs.save(SessionFilesManager.workplacePath(pid, sid, "story/a.md"), "body"));
        const m1 = await db.appendMessage(sid, "user", "1");
        await db.messageCheckpoint.capture(sid, pid, m1.id);

        const srcMetaPath = `/projects/${pid}/sessions/${sid}/meta/secret.md`;
        // 源会话 meta 文件：fork 后不得出现在目标树，也不得有任何版本行
        const metaWrite = await db.vfs.write(srcMetaPath, "meta-body");
        if (!metaWrite.ok) throw metaWrite.error;

        const forked = unwrap(await db.messages.fork(sid, unwrap(await db.messages.queryByParams({ sessionId: sid })).at(-1)!.id));
        const forkedMsgs = unwrap(await db.messages.queryByParams({ sessionId: forked.id }));
        assert.ok(forkedMsgs.length >= 1);
        const forkMetaPath = `/projects/${pid}/sessions/${forked.id}/meta/secret.md`;

        // meta 不复制：目标树无该 entry 行，源行原样
        assert.equal(unwrap(await db.entryRepo.queryByPath(forkMetaPath)), null, "目标会话 meta 文件行不得存在");
        assert.ok(unwrap(await db.entryRepo.queryByPath(srcMetaPath)) != null, "源会话 meta 文件行不受影响");

        // meta 版本行不搬：目标 meta 前缀下无任何版本行
        const metaRevs = await db.conn.query<{ n: number }>(
            `SELECT COUNT(*) AS n FROM vfs_revision WHERE path = ? OR (path >= ? AND path < ?)`,
            [forkMetaPath, `${forkMetaPath}/`, `${forkMetaPath}0`],
        );
        assert.equal(Number(metaRevs[0]!.n), 0, "目标会话 meta 前缀下不得有 revision 行");

        // record 不含 meta：搬运来的锚点 payload 仍只锁 workplace 相对路径
        const checkpoints = db.checkpointRepo;
        const forkedAnchorMsg = forkedMsgs.find((msg) => msg.seq === m1.seq)!;
        const tree = await loadRecordTree(checkpoints, forked.id, forkedAnchorMsg.id);
        assert.ok(tree, `来源锚点应搬到副本对应消息 ${forkedAnchorMsg.id}`);
        assert.deepEqual([...tree.keys()].sort(), ["story/a.md"], "record 只含 workplace 相对路径，不含 meta");
        // workplace 文件照常搬运版本行
        const live = unwrap(await db.vfs.read(SessionFilesManager.workplacePath(pid, forked.id, "story/a.md")));
        const revisions = new SqliteVfsRevisionRepository(new TdbcTemplate(db.conn));
        assert.ok(unwrap(await revisions.queryByParams({ path: SessionFilesManager.workplacePath(pid, forked.id, "story/a.md"), version: live.version }))[0] != null);

        // 目标父链目录行：fork 目标会话根与 workplace 根必须是真实目录行——copyTree
        // 目录段跳过源根自身，两行由 fork 链的 ensureDir 补（spec §3.1 各级
        // 真实目录行；漏补则无行且无子项的 list 报 VFS_NOT_FOUND，导航断链）。
        const forkSessionRoot = `/projects/${pid}/sessions/${forked.id}`;
        for (const [name, path] of [["会话根", forkSessionRoot], ["workplace 根", SessionFilesManager.workplaceRoot(pid, forked.id)]] as const) {
            const row = unwrap(await db.entryRepo.queryByPath(path));
            assert.ok(row != null, `fork 目标${name}行 ${path} 必须存在`);
            assert.equal(row.entryKind, "directory");
        }
    });
});

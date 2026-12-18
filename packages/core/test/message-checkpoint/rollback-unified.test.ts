/**
 * 回滚链新形态自测（T-RB1a / T-RB3 / T-LS3，spec §3.2 变更点 23）。
 *
 * 自造新形态锚点数据（不依赖 Step 11 才建的 MIG 夹具）：
 * - T-RB1a：工作区与目标记录一致；entry 已删场景按路径复活；0 号文件行按 S-4
 *   拍板处理——记录里条目记 (路径, 0) 的老数据，回滚按「当时无文件」处理：live 有
 *   文件就删掉、live 无文件 no-op（capture 现在会给每个文件记版本，(路径, 0) 只
 *   出现在老数据上，夹具直接写记录行）。
 * - T-RB3：undo_send / rewind 截断点语义；会话 meta 不受回滚影响；fork 后回滚
 *   会话 meta 同样不被拨动。（回滚改成强制回退后不再有「事务内不删版本、提交后
 *   安排清理」与「回滚删除发 source='rollback' 墓碑」两条，对应用例已退役。）
 * - T-LS3：回滚过程对工作区的扫描从两遍减到一遍（prd.md:186）——观测面为
 *   live 扫描语句（entry_kind='file' AND path >=）的执行次数。
 *
 * @module test/message-checkpoint/rollback-unified
 */

import { outcomeValue } from "../helpers/outcome-value.js";
import { unwrap } from "../helpers/result-unwrap.js";
import { getInternalRow } from "../helpers/fresh-core.js";
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { SessionFiles } from "../../src/internal/domain/manager/message-checkpoint/list-session-files.manager.js";
import { CheckpointPayload } from "../../src/internal/domain/component/message-checkpoint/checkpoint-payload-codec.js";
import { openCheckpointDb, checkpointTestId, type CheckpointDb } from "../helpers/checkpoint-db.js";
import type { Row, TdbcConnection } from "../../src/api/driver/tdbc.js";

let db: CheckpointDb;

before(async () => {
    db = await openCheckpointDb();
});
after(async () => {
    await db.conn.close();
});

/** 会话 workplace 子树内现有文件的绝对路径集合。 */
async function livePaths(projectId: string, sessionId: string): Promise<string[]> {
    const heads = unwrap(await db.entryRepo.queryByPrefix({ pathPrefix: SessionFiles.workplaceRoot(projectId, sessionId), entryKind: "file" }));
    return heads.map((head) => head.path);
}

/** user1 → assistantA(+capture) → user2 → assistantB 的最小 rewind 夹具。 */
async function seedRewindFixture(prefix: string, anchorBody: string, tailBody: string): Promise<{ projectId: string; sessionId: string; anchorId: string; rel: string }> {
    const projectId = checkpointTestId(`${prefix}-p`);
    const sessionId = checkpointTestId(`${prefix}-s`);
    await db.createProject(projectId);
    await db.createSession(projectId, sessionId);
    await db.appendMessage(sessionId, "user", "q1");
    const anchorA = await db.appendMessage(sessionId, "assistant", "a1");
    await db.writeWorkplaceFile(projectId, sessionId, "story.md", anchorBody);
    await db.messageCheckpoint.capture(sessionId, projectId, anchorA.id);
    await db.appendMessage(sessionId, "user", "q2");
    await db.appendMessage(sessionId, "assistant", "a2");
    await db.writeWorkplaceFile(projectId, sessionId, "story.md", tailBody);
    return { projectId, sessionId, anchorId: anchorA.id, rel: "story.md" };
}

// ---------------------------------------------------------------------------
// T-RB1a：回滚链新形态
// ---------------------------------------------------------------------------

describe("T-RB1a: 回滚链新形态", () => {
    it("工作区与目标记录一致（rewind：恢复锚点树、删 tail 期新文件、截断消息）", async () => {
        const fx = await seedRewindFixture("rb1-consistent", "anchor-body", "tail-body");
        // tail 期新增文件（不在锚点记录里 → 删集合）
        await db.writeWorkplaceFile(fx.projectId, fx.sessionId, "tail-new.md", "tail-new");

        await db.sessionFs.rollbackFilesToMessage(fx.sessionId, fx.projectId, fx.anchorId);

        const paths = await livePaths(fx.projectId, fx.sessionId);
        assert.deepEqual(paths, [SessionFiles.workplacePath(fx.projectId, fx.sessionId, fx.rel)], "工作区应恰好恢复到锚点记录的树");
        assert.equal(unwrap(await db.vfs.read(SessionFiles.workplacePath(fx.projectId, fx.sessionId, fx.rel))).content, "anchor-body");
        const messages = outcomeValue(await db.messages.listBySession(fx.sessionId));
        assert.equal(messages.length, 2, "tail 消息应被截断到锚点");
    });

    it("entry 已删场景按路径复活", async () => {
        const fx = await seedRewindFixture("rb1-revive", "anchor-body", "tail-body");
        // tail 期删除文件（entry 行不在了）——回滚时目标路径的 entry 不在，
        // 按路径原位复活（记录不再带 entryId，恢复按路径进行）。
        const removed = await db.vfs.rm(SessionFiles.workplacePath(fx.projectId, fx.sessionId, fx.rel));
        if (!removed.ok) throw removed.error;
        assert.deepEqual(await livePaths(fx.projectId, fx.sessionId), [], "tail 期删除后 live 树应为空");

        await db.sessionFs.rollbackFilesToMessage(fx.sessionId, fx.projectId, fx.anchorId);

        const path = SessionFiles.workplacePath(fx.projectId, fx.sessionId, fx.rel);
        const entry = await db.entryRepo.queryByPath(path);
        if (!entry.ok) throw entry.error;
        assert.ok(entry.value != null, "已删 entry 应按路径复活");
        assert.equal(entry.value.entryKind, "file");
        assert.equal(unwrap(await db.vfs.read(path)).content, "anchor-body", "复活后的内容应为锚点版本");
    });

    it("0 号文件行：live 有文件 ⇒ 回滚删除该文件（S-4）", async () => {
        const projectId = checkpointTestId("rb1-zero-live-p");
        const sessionId = checkpointTestId("rb1-zero-live-s");
        await db.createProject(projectId);
        await db.createSession(projectId, sessionId);
        // 直接插一个无任何版本行的文件 entry（head_version=0），并给锚点写一条
        // 记 (路径, 0) 的记录行（老数据形态）。
        const zeroPath = SessionFiles.workplacePath(projectId, sessionId, "no-version.md");
        const seeded = await db.entryRepo.insertBatch([{ path: zeroPath, entryKind: "file", contentHash: "orphan-content", headVersion: 0, mtimeMs: Date.now() }]);
        if (!seeded.ok) throw seeded.error;
        const user1 = await db.appendMessage(sessionId, "user", "q1");
        const anchor = await db.appendMessage(sessionId, "assistant", "a1");
        const inserted = await db.checkpointRepo.insertCheckpoint({ sessionId, messageId: anchor.id, createdAtMs: Date.now(), record: CheckpointPayload.encode([{ path: "no-version.md", version: 0 }]) });
        if (!inserted.ok) throw inserted.error;
        const tree = unwrap(await db.checkpointRepo.loadRecordTree(sessionId, anchor.id));
        assert.ok(tree != null && tree.get("no-version.md") === 0, "夹具前置：锚点记录应含 (no-version.md, 0)");

        // tail 期同路径写入正常文件。
        await db.writeWorkplaceFile(projectId, sessionId, "no-version.md", "real-content");
        await db.appendMessage(sessionId, "assistant", "a2");

        await db.sessionFs.rollbackFilesToMessage(sessionId, projectId, anchor.id);

        // 「当时无文件」：live 有文件 → 回滚把它删掉。
        const paths = await livePaths(projectId, sessionId);
        assert.equal(paths.includes(zeroPath), false, "live 文件应被回滚删除");
        assert.ok(user1.id.length > 0);
    });

    it("0 号文件行：live 无文件 ⇒ no-op（不报 revision missing、不发版本行）", async () => {
        const projectId = checkpointTestId("rb1-zero-gone-p");
        const sessionId = checkpointTestId("rb1-zero-gone-s");
        await db.createProject(projectId);
        await db.createSession(projectId, sessionId);
        const zeroPath = SessionFiles.workplacePath(projectId, sessionId, "gone.md");
        const seeded = await db.entryRepo.insertBatch([{ path: zeroPath, entryKind: "file", contentHash: "orphan-content", headVersion: 0, mtimeMs: Date.now() }]);
        if (!seeded.ok) throw seeded.error;
        const anchor = await db.appendMessage(sessionId, "assistant", "a1");
        const inserted = await db.checkpointRepo.insertCheckpoint({ sessionId, messageId: anchor.id, createdAtMs: Date.now(), record: CheckpointPayload.encode([{ path: "gone.md", version: 0 }]) });
        if (!inserted.ok) throw inserted.error;
        assert.ok(unwrap(await db.checkpointRepo.loadRecordTree(sessionId, anchor.id))?.get("gone.md") === 0);

        // 写完记录之后直接删掉该文件行（不记版本）：live 无文件。
        const removed = await db.entryRepo.deleteByPath(zeroPath, { recursive: false });
        if (!removed.ok) throw removed.error;
        const before = await db.conn.query<{ n: number }>(`SELECT COUNT(*) AS n FROM vfs_revision WHERE path = ?`, [zeroPath]);

        await db.sessionFs.rollbackFilesToMessage(sessionId, projectId, anchor.id);

        const after = await db.conn.query<{ n: number }>(`SELECT COUNT(*) AS n FROM vfs_revision WHERE path = ?`, [zeroPath]);
        assert.equal(Number(after[0]!.n), Number(before[0]!.n), "live 无文件时 0 号条目应 no-op，不发任何墓碑行");
        assert.equal(Number(after[0]!.n), 0, "该路径本无版本行，回滚后也不应凭空产生");
    });
});

// ---------------------------------------------------------------------------
// T-RB3：回滚语义回归
// ---------------------------------------------------------------------------

describe("T-RB3: 截断点语义", () => {
    it("undo_send 截断点语义不变：回滚 user 保留 prior 消息并对齐发送前 checkpoint", async () => {
        const projectId = checkpointTestId("rb3-u1-p");
        const sessionId = checkpointTestId("rb3-u1-s");
        await db.createProject(projectId);
        await db.createSession(projectId, sessionId);

        await db.writeWorkplaceFile(projectId, sessionId, "state.md", "baseline");
        const priorAsst = await db.appendMessage(sessionId, "assistant", "setup");
        await db.messageCheckpoint.capture(sessionId, projectId, priorAsst.id);

        const user1 = await db.appendMessage(sessionId, "user", "prompt");
        const asst1 = await db.appendMessage(sessionId, "assistant", "reply");
        await db.writeWorkplaceFile(projectId, sessionId, "state.md", "after-user1");
        await db.messageCheckpoint.capture(sessionId, projectId, asst1.id);
        await db.appendMessage(sessionId, "user", "follow-up");

        await db.sessionFs.rollbackFilesToMessage(sessionId, projectId, user1.id);

        assert.equal(unwrap(await db.vfs.read(SessionFiles.workplacePath(projectId, sessionId, "state.md"))).content, "baseline");
        const messages = outcomeValue(await db.messages.listBySession(sessionId));
        assert.equal(messages.length, 1);
        assert.equal(messages[0]!.id, priorAsst.id, "undo_send 应保留 prior 消息、截断 anchor 及其后");
    });

    it("rewind 截断点语义不变：锚点消息保留、文件恢复锚点版本", async () => {
        const fx = await seedRewindFixture("rb3-rewind", "anchor-body", "tail-body");
        const before = outcomeValue(await db.messages.listBySession(fx.sessionId));

        await db.sessionFs.rollbackFilesToMessage(fx.sessionId, fx.projectId, fx.anchorId);

        const after = outcomeValue(await db.messages.listBySession(fx.sessionId));
        assert.equal(after.length, 2, "rewind 应保留锚点及其之前的消息");
        assert.equal(after[after.length - 1]!.id, fx.anchorId, "锚点消息本身应保留");
        assert.ok(after.length < before.length, "tail 消息应被截断");
        assert.equal(unwrap(await db.vfs.read(SessionFiles.workplacePath(fx.projectId, fx.sessionId, fx.rel))).content, "anchor-body");
    });

    it("会话 meta 不受回滚影响（live 扫描收窄 workplace 子树）", async () => {
        const projectId = checkpointTestId("rb3-meta-p");
        const sessionId = checkpointTestId("rb3-meta-s");
        await db.createProject(projectId);
        await db.createSession(projectId, sessionId);
        await db.writeWorkplaceFile(projectId, sessionId, "story.md", "anchor-body");
        const metaWrite = await db.vfs.write(`/projects/${projectId}/sessions/${sessionId}/meta/notes.md`, "meta-note");
        if (!metaWrite.ok) throw metaWrite.error;
        const anchor = await db.appendMessage(sessionId, "assistant", "a1");
        await db.messageCheckpoint.capture(sessionId, projectId, anchor.id);
        await db.appendMessage(sessionId, "assistant", "a2");
        await db.writeWorkplaceFile(projectId, sessionId, "story.md", "tail-body");

        await db.sessionFs.rollbackFilesToMessage(sessionId, projectId, anchor.id);

        const metaPath = `/projects/${projectId}/sessions/${sessionId}/meta/notes.md`;
        assert.equal(unwrap(await db.vfs.read(metaPath)).content, "meta-note", "会话 meta 文件不得被回滚删除或改写（验收 prd.md:223）");
        assert.equal(unwrap(await db.vfs.read(SessionFiles.workplacePath(projectId, sessionId, "story.md"))).content, "anchor-body");
    });

    it("fork 后回滚，会话 meta 同样不被拨动", async () => {
        const projectId = checkpointTestId("rb3-fork-p");
        const srcSid = checkpointTestId("rb3-fork-src");
        const tgtSid = checkpointTestId("rb3-fork-tgt");
        await db.createProject(projectId);
        await db.createSession(projectId, srcSid);
        await db.createSession(projectId, tgtSid);
        await db.writeWorkplaceFile(projectId, srcSid, "story.md", "v1");

        // fork 链 VFS + 播种段直调（真实 db.messages.fork 端到端由 fork-copy-parity
        // T-F2 承载；本用例锁回滚侧语义：record 只含 workplace 相对路径 ⇒ 回滚不碰 meta）。
        // 三个成员各自开事务，与生产 fork 链的边界一致。
        const copied = await getInternalRow("vfsTreeManager").copy({ from: SessionFiles.workplaceRoot(projectId, srcSid), to: SessionFiles.workplaceRoot(projectId, tgtSid) });
        if (!copied.ok) throw copied.error;
        const seeder = getInternalRow("forkCopySeeder");
        const prepared = await seeder.prepareTarget({ projectId, sourceSessionId: srcSid, targetSessionId: tgtSid });
        if (!prepared.ok) throw prepared.error;
        const forkMessage = { id: `${tgtSid}-m1`, sessionId: tgtSid, seq: 1, role: "user", content: { blocks: [{ type: "text" as const, text: "m1" }] }, provider: null, modelName: null, providerId: null, raw: null, createdAtMs: Date.now(), hidden: false };
        const seededMessages = await seeder.seedMessages({ projectId, targetSessionId: tgtSid, messages: [forkMessage] });
        if (seededMessages.kind !== "completed") throw seededMessages.kind === "failed" ? seededMessages.error : new Error("cancelled");

        // fork 目标写 meta 文件 + 改写 workplace（真实链中 meta 不复制，这里是
        // fork 之后用户/智能体在 fork 会话里新建的 meta 内容）。
        const forkMetaPath = `/projects/${projectId}/sessions/${tgtSid}/meta/notes.md`;
        const metaWrite = await db.vfs.write(forkMetaPath, "fork-meta-note");
        if (!metaWrite.ok) throw metaWrite.error;
        await db.writeWorkplaceFile(projectId, tgtSid, "story.md", "v2");

        // 回滚 fork 目标到播种锚点（undo_send：无 prior → 用 anchor 自身 record）。
        await db.sessionFs.rollbackFilesToMessage(tgtSid, projectId, forkMessage.id);

        assert.equal(unwrap(await db.vfs.read(forkMetaPath)).content, "fork-meta-note", "fork 后回滚不得拨动会话 meta");
        assert.equal(unwrap(await db.vfs.read(SessionFiles.workplacePath(projectId, tgtSid, "story.md"))).content, "v1", "workplace 文件应拨回播种版本");
    });
});

// ---------------------------------------------------------------------------
// T-LS3：回滚过程对工作区的扫描从两遍减到一遍
// ---------------------------------------------------------------------------

describe("T-LS3: 回滚事务内工作区扫描一次", () => {
    it("一次成功回滚的 live 扫描语句恰好执行 1 次（无 plan 段扫描）", async () => {
        // 计数层必须从 open 起就包上（service 构造时持有 conn 引用）。
        const sqls: string[] = [];
        const record = (sql: string): void => {
            sqls.push(sql.replace(/\s+/g, " "));
        };
        const wrap = (raw: TdbcConnection): TdbcConnection => ({
            execute: (sql, p) => {
                record(sql);
                return raw.execute(sql, p);
            },
            query: <R extends Row = Row>(sql: string, p?: readonly unknown[]) => {
                record(sql);
                return raw.query<R>(sql, p);
            },
            batch: (sql, pl) => {
                record(sql);
                return raw.batch(sql, pl);
            },
            transaction: async <T>(fn: (tx: TdbcConnection) => Promise<T>): Promise<T> =>
                raw.transaction((tx) => fn({
                    execute: (sql, p) => {
                        record(sql);
                        return tx.execute(sql, p);
                    },
                    query: <U extends Row = Row>(sql: string, p?: readonly unknown[]) => {
                        record(sql);
                        return tx.query<U>(sql, p);
                    },
                    batch: (sql, pl) => {
                        record(sql);
                        return tx.batch(sql, pl);
                    },
                    transaction: <U>(nested: (tx2: TdbcConnection) => Promise<U>) => tx.transaction(nested),
                    close: () => tx.close(),
                })),
            close: () => raw.close(),
        });
        const counted = await openCheckpointDb({ wrapConn: wrap });
        try {
            const projectId = checkpointTestId("ls3-p");
            const sessionId = checkpointTestId("ls3-s");
            await counted.createProject(projectId);
            await counted.createSession(projectId, sessionId);
            await counted.writeWorkplaceFile(projectId, sessionId, "story.md", "anchor-body");
            const anchor = await counted.appendMessage(sessionId, "assistant", "a1");
            await counted.messageCheckpoint.capture(sessionId, projectId, anchor.id);
            await counted.appendMessage(sessionId, "assistant", "a2");
            await counted.writeWorkplaceFile(projectId, sessionId, "story.md", "tail-body");
            await counted.writeWorkplaceFile(projectId, sessionId, "tail-new.md", "tail-new");

            // 只统计回滚链发出的语句（capture 的扫描不计入）。
            sqls.length = 0;
            await counted.sessionFs.rollbackFilesToMessage(sessionId, projectId, anchor.id);

            // live 扫描语句特征：按范围取整个子树的条目并按路径排序，且不带行数上限——带 LIMIT 的是
            // 「目录里还有没有别的条目」的探测，只取两行，不算扫描。plan 段已不做 live 全树扫描，
            // 事务内 reconcile 恰好扫一次。
            const scans = sqls.filter((sql) => sql.includes("FROM vfs_entry WHERE path >= ? AND path < ? ORDER BY path") && !sql.includes("LIMIT")).length;
            assert.equal(scans, 1, `回滚过程对工作区的扫描必须恰好一遍（prd.md:186），实际 ${scans} 次`);
            assert.equal(unwrap(await counted.vfs.read(SessionFiles.workplacePath(projectId, sessionId, "story.md"))).content, "anchor-body");
        } finally {
            await counted.conn.close();
        }
    });
});

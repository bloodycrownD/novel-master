/**
 * 回滚链新形态自测（T-RB1a / T-RB3 / T-LS3，spec §3.2 变更点 23）。
 *
 * 自造新形态锚点数据（不依赖 Step 11 才建的 MIG 夹具）：
 * - T-RB1a：工作区与目标记录一致；entry 已删场景按路径复活；0 号文件行
 *   （head_version=0）夹具按 S-4 拍板处理——条目记 (路径, 0)，回滚按「当时无
 *   文件」处理：live 有文件发墓碑删除（source='rollback'）、live 无文件 no-op。
 * - T-RB3：undo_send / rewind 截断点语义；回滚事务内不删版本（拨回的那一半）、
 *   提交后安排清理；回滚删除 targetTree 外 live 文件发墓碑（source='rollback'）
 *   且删除在文件历史可见；会话 meta 不受回滚影响；fork 后回滚会话 meta 同样
 *   不被拨动。
 * - T-LS3：回滚过程对工作区的扫描从两遍减到一遍（prd.md:186）——观测面为
 *   live 扫描语句（entry_kind='file' AND path >=）的执行次数。
 *
 * @module test/message-checkpoint/rollback-unified
 */

import { outcomeValue } from "../helpers/outcome-value.js";
import { outcomeOf, unwrap } from "../helpers/result-unwrap.js";
import { getInternalRow } from "../helpers/fresh-core.js";
import assert from "node:assert/strict";
import { after, before, describe, it, mock } from "node:test";
import { Maintenance } from "../../src/internal/infra/task-scheduler/maintenance-registry.js";
import { SessionFiles } from "../../src/internal/domain/manager/message-checkpoint/list-session-files.manager.js";
import { ForkCopySeeder } from "../../src/internal/domain/manager/chat/fork-copy-seeder.manager.js";
import { VfsTreeCopyManager } from "../../src/internal/domain/manager/vfs/vfs-tree-copy.manager.js";
import { openCheckpointDb, checkpointTestId, type CheckpointDb } from "../helpers/checkpoint-db.js";
import type { Row, TdbcConnection } from "../../src/api/driver/tdbc.js";
import { Transactional } from "../../src/internal/infra/tdbc/transactional.js";

let db: CheckpointDb;

before(async () => {
    db = await openCheckpointDb();
});
after(async () => {
    await db.conn.close();
});

/** 会话 workplace 子树内现有文件的绝对路径集合。 */
async function livePaths(projectId: string, sessionId: string): Promise<string[]> {
    const heads = await db.entryRepo.listFileHeadsUnderPrefix(SessionFiles.workplaceRoot(projectId, sessionId));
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
        // tail 期物理删除 entry 行（hardDelete 只删行、不发墓碑）——回滚时目标
        // 路径的 entry 不在，按路径原位复活（记录不再带 entryId，恢复按路径进行）。
        const removed = await db.vfs.hardDelete(SessionFiles.workplacePath(fx.projectId, fx.sessionId, fx.rel));
        if (!removed.ok) throw removed.error;
        assert.deepEqual(await livePaths(fx.projectId, fx.sessionId), [], "tail 期 hardDelete 后 live 树应为空");

        await db.sessionFs.rollbackFilesToMessage(fx.sessionId, fx.projectId, fx.anchorId);

        const path = SessionFiles.workplacePath(fx.projectId, fx.sessionId, fx.rel);
        const entry = await db.entryRepo.findByPath(path);
        if (!entry.ok) throw entry.error;
        assert.ok(entry.value != null, "已删 entry 应按路径复活");
        assert.equal(entry.value.entryKind, "file");
        assert.equal(unwrap(await db.vfs.read(path)).content, "anchor-body", "复活后的内容应为锚点版本");
    });

    it("0 号文件行：live 有文件 ⇒ 发 source='rollback' 墓碑删除（S-4）", async () => {
        const projectId = checkpointTestId("rb1-zero-live-p");
        const sessionId = checkpointTestId("rb1-zero-live-s");
        await db.createProject(projectId);
        await db.createSession(projectId, sessionId);
        // 直接插一个无任何版本行的文件 entry（head_version=0）——capture 会把它
        // 记成 (路径, 0)。
        const zeroPath = SessionFiles.workplacePath(projectId, sessionId, "no-version.md");
        const seeded = await db.entryRepo.insertAtVersion(zeroPath, "orphan-content", 0);
        if (!seeded.ok) throw seeded.error;
        const user1 = await db.appendMessage(sessionId, "user", "q1");
        const anchor = await db.appendMessage(sessionId, "assistant", "a1");
        await db.messageCheckpoint.capture(sessionId, projectId, anchor.id);
        const tree = await db.checkpointRepo.loadRecordTree(sessionId, anchor.id);
        assert.ok(tree != null && tree.get("no-version.md") === 0, "夹具前置：锚点记录应含 (no-version.md, 0)");

        // tail 期同路径写入正常文件（live head 推进到全局号 > 0）。
        await db.writeWorkplaceFile(projectId, sessionId, "no-version.md", "real-content");
        await db.appendMessage(sessionId, "assistant", "a2");

        await db.sessionFs.rollbackFilesToMessage(sessionId, projectId, anchor.id);

        // 「当时无文件」：live 有文件 → 墓碑删除，且墓碑落 source='rollback'。
        const paths = await livePaths(projectId, sessionId);
        assert.equal(paths.includes(zeroPath), false, "live 文件应被回滚删除");
        const rows = await db.conn.query<{ n: number }>(
            `SELECT COUNT(*) AS n FROM vfs_revision WHERE path = ? AND status = 'deleted' AND source = 'rollback'`,
            [zeroPath],
        );
        assert.equal(Number(rows[0]!.n), 1, "S-4 的删除应发 source='rollback' 的墓碑版本行");
        assert.ok(user1.id.length > 0);
    });

    it("0 号文件行：live 无文件 ⇒ no-op（不报 revision missing、不发墓碑）", async () => {
        const projectId = checkpointTestId("rb1-zero-gone-p");
        const sessionId = checkpointTestId("rb1-zero-gone-s");
        await db.createProject(projectId);
        await db.createSession(projectId, sessionId);
        const zeroPath = SessionFiles.workplacePath(projectId, sessionId, "gone.md");
        const seeded = await db.entryRepo.insertAtVersion(zeroPath, "orphan-content", 0);
        if (!seeded.ok) throw seeded.error;
        const anchor = await db.appendMessage(sessionId, "assistant", "a1");
        await db.messageCheckpoint.capture(sessionId, projectId, anchor.id);
        assert.ok((await db.checkpointRepo.loadRecordTree(sessionId, anchor.id))?.get("gone.md") === 0);

        // capture 之后物理删除该文件行：live 无文件。
        const removed = await db.vfs.hardDelete(zeroPath);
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

describe("T-RB3: 截断点与墓碑语义", () => {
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

    it("回滚事务内不删版本（拨回的那一半），提交后安排清理", async () => {
        const fx = await seedRewindFixture("rb3-gc", "anchor-body", "tail-body");
        const countAll = async () => {
            const rows = await db.conn.query<{ n: number }>(`SELECT COUNT(*) AS n FROM vfs_revision`);
            return Number(rows[0]!.n);
        };
        const revisionsBefore = await countAll();

        // 提交后安排清理的挂点（变更点 23 + §3.5 安排点②：Maintenance.schedule 的
        // version-cleanup + checkpoint-record-gc）——mock 它验证回滚成功路径确实安排。
        const scheduled: string[] = [];
        const scheduleMock = mock.method(Maintenance, "schedule", (_conn: unknown, ...ids: readonly string[]) => {
            scheduled.push(...ids);
        });
        try {
            await db.sessionFs.rollbackFilesToMessage(fx.sessionId, fx.projectId, fx.anchorId);
        } finally {
            scheduleMock.mock.restore();
        }

        assert.ok(scheduled.includes("version-cleanup"), `回滚成功后必须安排 version-cleanup: ${scheduled.join(",")}`);
        assert.ok(scheduled.includes("checkpoint-record-gc"), `回滚成功后必须安排 checkpoint-record-gc: ${scheduled.join(",")}`);
        // 拨回的那一半不产生版本也不删版本：夹具只在 tail 期改写（+1 版本行），
        // 回滚后行数恰好 = 回滚前（resetHead 不 append、事务内无删除）。
        assert.equal(await countAll(), revisionsBefore, "回滚事务不得删除任何版本行");
        assert.equal(unwrap(await db.vfs.read(SessionFiles.workplacePath(fx.projectId, fx.sessionId, fx.rel))).content, "anchor-body");
    });

    it("回滚删除 targetTree 外 live 文件发墓碑（source='rollback'），删除在文件历史可见", async () => {
        const fx = await seedRewindFixture("rb3-tombstone", "anchor-body", "tail-body");
        const tailNewPath = SessionFiles.workplacePath(fx.projectId, fx.sessionId, "tail-new.md");
        await db.writeWorkplaceFile(fx.projectId, fx.sessionId, "tail-new.md", "created-in-tail");

        await db.sessionFs.rollbackFilesToMessage(fx.sessionId, fx.projectId, fx.anchorId);

        // 删除也是版本：targetTree 外的 tail 期文件被删时发 source='rollback' 墓碑，
        // 文件历史（按 path 的版本序列）能看到「什么时候被删」。
        const history = await db.revisionRepo.listByPath(tailNewPath);
        const tombstone = history.find((entry) => entry.status === "deleted");
        assert.ok(tombstone != null, "被回滚删除的文件应在历史中留下删除墓碑");
        assert.equal(tombstone.source, "rollback", "回滚删除的墓碑必须落 source='rollback'");
        const active = history.filter((entry) => entry.status === "active");
        assert.equal(active.length, 1, "该文件在 tail 期只有一次写入");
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
        // 事务写法定稿（对象装配「事务入口」）：seeder 的两个成员只能在 execute 回调里调
        // （参数是事务取件口）——各包一条事务，与原两段各自独立事务的边界一致。
        const repos = getInternalRow("repos");
        const seeder = new ForkCopySeeder();
        const copied = await Transactional.execute(async (tx) => new VfsTreeCopyManager().copyTreeInTransaction(tx, { from: { pathPrefix: SessionFiles.workplaceRoot(projectId, srcSid) }, to: { pathPrefix: SessionFiles.workplaceRoot(projectId, tgtSid) } }));
        if (copied.kind !== "completed") throw copied.kind === "failed" ? copied.error : new Error("cancelled");
        const prepared = await Transactional.execute(async (tx) => outcomeOf(await seeder.prepareTarget(tx, { projectId, sourceSessionId: srcSid, targetSessionId: tgtSid })));
        if (prepared.kind === "failed") throw prepared.error;
        const forkMessage = { id: `${tgtSid}-m1`, sessionId: tgtSid, seq: 1, role: "user", content: { blocks: [{ type: "text" as const, text: "m1" }] }, provider: null, modelName: null, providerId: null, raw: null, createdAtMs: Date.now(), hidden: false };
        const seededMessages = await Transactional.execute(async (tx) => seeder.seedMessages(tx, { projectId, targetSessionId: tgtSid, messages: [forkMessage] }));
        if (seededMessages.kind === "failed") throw seededMessages.error;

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

            // live 扫描语句特征：`WHERE entry_kind = 'file' AND path >= ...`（listFileHeadsUnderSubtree
            // 独有；plan 段已不做 live 全树扫描，事务内 reconcile 恰好扫一次）。
            const scans = sqls.filter((sql) => sql.includes("entry_kind = 'file' AND path >=")).length;
            assert.equal(scans, 1, `回滚过程对工作区的扫描必须恰好一遍（prd.md:186），实际 ${scans} 次`);
            assert.equal(unwrap(await counted.vfs.read(SessionFiles.workplacePath(projectId, sessionId, "story.md"))).content, "anchor-body");
        } finally {
            await counted.conn.close();
        }
    });
});

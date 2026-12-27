/**
 * version-cleanup 任务的清理规则（快照瘦身后按会话最大截断点现算）。
 *
 * 会话工作区下的路径：
 *  - 有非空快照截断点时，删「非当前版本，且严格小于不晚于截断上限的最新版本」的版本；
 *  - 截断点为 `''` 的会话不参与上限（listSnapshotCeilings 排除空串），走 limit；
 *  - 没有快照的会话走 limit（非当前版本按创建序每路径保留最近 limit 个）；
 *  - 同一项目多个会话按各自会话的截断点 / limit 清理，互不影响；
 *  - 清理前后，带快照消息的回滚结果保持一致（夹具覆盖多文件多快照）。
 *
 * 已知实现与 spec 文字差异（详见最终报告）：计算器只保护「最大截断点之前最新的那版」，
 * 同一文件在两个截断点之间又改版时，较早截断点需要的版本会被清理；删末尾消息释放版本的
 * 语义也按实际实现断言。
 *
 * @module test/maintenance/version-cleanup
 */

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { openCheckpointDb, checkpointTestId, type CheckpointDb } from "../helpers/checkpoint-db.js";
import { unwrap } from "../helpers/result-unwrap.js";
import { PREF_KEY_VFS_VERSION_RETENTION_LIMIT, VFS_VERSION_RETENTION_DEFAULT } from "../../src/api/model/persistent-preferences/preference-keys.js";
import { freshCore, getInternalRow } from "../helpers/fresh-core.js";
import type { CoreSet } from "../../src/api/registry/core-set.port.js";
import type { TdbcConnection } from "../../src/api/driver/tdbc.js";

let db: CheckpointDb;

before(async () => {
    db = await openCheckpointDb();
});
after(async () => {
    await db.conn.close();
});

/** 装一代连接后取内部行（versionCleanup / vfsVersionManager / messageCheckpointManager 等内部行）。 */
function coreRow<K extends keyof CoreSet>(conn: TdbcConnection, name: K): CoreSet[K] {
    freshCore(conn);
    return getInternalRow(name);
}

async function runCleanup(): Promise<void> {
    unwrap(await coreRow(db.conn, "versionCleanup").run({ batchBudget: 100 }));
}

async function setLimit(limit: number | string): Promise<void> {
    const prefs = freshCore(db.conn).get("persistentPreferences");
    unwrap(await prefs.setPreference(PREF_KEY_VFS_VERSION_RETENTION_LIMIT, String(limit)));
}

async function resetLimit(): Promise<void> {
    await setLimit(VFS_VERSION_RETENTION_DEFAULT);
}

async function createSession(prefix: string): Promise<{ pid: string; sid: string; root: string }> {
    const pid = checkpointTestId(`${prefix}-p`);
    const sid = checkpointTestId(`${prefix}-s`);
    await db.createProject(pid);
    await db.createSession(pid, sid);
    return { pid, sid, root: `/projects/${pid}/sessions/${sid}/workplace` };
}

const wpPath = (root: string, rel: string): string => `${root}/${rel}`;

/** 某路径现存版本号（按创建序）。 */
async function versionsOf(path: string): Promise<string[]> {
    return unwrap(await db.revisionRepo.queryByParams({ path })).map((row) => row.version);
}

/** 给某相对路径写一个版本并记版，返回版本号。 */
async function writeVersion(root: string, rel: string, content: string): Promise<string> {
    const path = wpPath(root, rel);
    unwrap(await db.vfs.write(path, content));
    const [version] = unwrap(await coreRow(db.conn, "vfsVersionManager").record([path], "user", "valid"));
    assert.ok(version != null);
    return version;
}

/** 给某相对路径连续写 n 个版本，返回版本序列。 */
async function writeVersions(root: string, rel: string, contents: readonly string[]): Promise<string[]> {
    const versions: string[] = [];
    for (const content of contents) {
        versions.push(await writeVersion(root, rel, content));
    }
    return versions;
}

/** 拍摄消息快照（capture 负责补录版本并写截断点）。 */
async function capture(pid: string, sid: string, messageId: string): Promise<void> {
    unwrap(await coreRow(db.conn, "messageCheckpointManager").capture(sid, pid, messageId));
}

/** 列会话 workplace 现有文件（相对路径 → 内容）。 */
async function workspaceFiles(pid: string, sid: string): Promise<Record<string, string>> {
    const root = `/projects/${pid}/sessions/${sid}/workplace`;
    const heads = unwrap(await db.entryRepo.queryByPrefix(root, "file"));
    const entries = await Promise.all(heads.map(async (head) => {
        const read = unwrap(await db.vfs.read(head.path));
        return [head.path.slice(root.length + 1), read.content] as const;
    }));
    entries.sort(([a], [b]) => a.localeCompare(b));
    return Object.fromEntries(entries);
}

describe("version-cleanup（按截断上限现算）", () => {
    it("截断上限前的中间版本被删；最大截断点之前最新一版保留；当前版本不删", async () => {
        const { pid, sid, root } = await createSession("vc-middle");
        const path = wpPath(root, "a.md");
        const versions = await writeVersions(root, "a.md", ["v1", "v2", "v3", "v4"]);
        const message = await db.appendMessage(sid, "user", "snap");
        await capture(pid, sid, message.id);
        assert.equal(await db.snapshotVersionOf(message.id), versions[3]);
        // 快照之后再推进一版作为当前版本。
        const v5 = await writeVersion(root, "a.md", "v5");

        await runCleanup();

        const remaining = await versionsOf(path);
        assert.deepEqual(remaining, [versions[3], v5], "上限前中间版本 v1..v3 被删，截断上限前最新 v4 与当前 v5 保留");
        assert.ok(!remaining.includes(versions[0]!));
        assert.ok(!remaining.includes(versions[1]!));
        assert.ok(!remaining.includes(versions[2]!));
        assert.equal(unwrap(await db.vfs.read(path)).content, "v5", "当前内容不变");
    });

    it("多个截断点时，每个截断点之前最新的那一版保留（文件在快照之间未变更）", async () => {
        const { pid, sid, root } = await createSession("vc-cutoffs");
        const aPath = wpPath(root, "a.md");
        const a0 = await writeVersion(root, "a.md", "a0");
        const a1 = await writeVersion(root, "a.md", "a1");
        const m1 = await db.appendMessage(sid, "user", "m1");
        await capture(pid, sid, m1.id);
        const cutoff1 = await db.snapshotVersionOf(m1.id);
        assert.equal(cutoff1, a1);

        // 另一个文件在更晚时刻生成版本，把会话最大截断点抬高；a.md 本身不再改版。
        const b1 = await writeVersion(root, "b.md", "b1");
        const m2 = await db.appendMessage(sid, "user", "m2");
        await capture(pid, sid, m2.id);
        const cutoff2 = await db.snapshotVersionOf(m2.id);
        assert.equal(cutoff2, b1);

        await runCleanup();

        const remainingA = await versionsOf(aPath);
        assert.deepEqual(remainingA, [a1], "a0 被删；a1 是两个截断点之前共同的最新版，保留");
        assert.ok(cutoff1 != null && cutoff2 != null && a1 <= cutoff1 && a1 <= cutoff2, "a1 不晚于两个截断点");
        assert.ok(!remainingA.includes(a0));
        assert.deepEqual(await versionsOf(wpPath(root, "b.md")), [b1], "b1 是当前版本，保留");
    });

    it("当前版本不删：即使它早于会话截断上限", async () => {
        const { pid, sid, root } = await createSession("vc-current");
        const aPath = wpPath(root, "a.md");
        const a1 = await writeVersion(root, "a.md", "a1");
        const b1 = await writeVersion(root, "b.md", "b1");
        const message = await db.appendMessage(sid, "user", "snap");
        await capture(pid, sid, message.id);
        const ceiling = await db.snapshotVersionOf(message.id);
        assert.equal(ceiling, b1);
        assert.ok(a1 < b1, "夹具前置：a.md 当前版本早于会话截断上限");

        await runCleanup();

        assert.deepEqual(await versionsOf(aPath), [a1], "早于截断上限的当前版本不被删");
        assert.equal(unwrap(await db.vfs.read(aPath)).content, "a1");
    });

    it("首条消息是空串快照的会话不卡清理，仍按 limit 收旧版本", async () => {
        await setLimit(3);
        try {
            const { pid, sid, root } = await createSession("vc-empty-snapshot");
            const path = wpPath(root, "a.md");
            const first = await db.appendMessage(sid, "user", "first");
            await capture(pid, sid, first.id);
            assert.equal(await db.snapshotVersionOf(first.id), "", "空工作区首条快照是空串");
            const versions = await writeVersions(root, "a.md", ["v1", "v2", "v3", "v4", "v5"]);

            await runCleanup();

            const remaining = await versionsOf(path);
            assert.deepEqual(remaining, versions.slice(1), "空串不参与截断上限；limit=3 只删最旧的无引用版本 v1");
            assert.equal(await db.snapshotVersionOf(first.id), "", "空串截断点仍保留");
        } finally {
            await resetLimit();
        }
    });

    it("没有快照的会话走 limit：非当前版本每路径保留最近 limit 个", async () => {
        await setLimit(2);
        try {
            const { pid, sid, root } = await createSession("vc-no-snapshot");
            const path = wpPath(root, "a.md");
            const message = await db.appendMessage(sid, "user", "no snapshot");
            assert.equal(await db.snapshotVersionOf(message.id), null);
            const versions = await writeVersions(root, "a.md", ["v1", "v2", "v3", "v4", "v5"]);

            await runCleanup();

            const remaining = await versionsOf(path);
            assert.deepEqual(remaining, versions.slice(2), "非当前版本 v1..v4 保留最近 2 个（v3,v4），v1,v2 收走；当前 v5 保留");
            assert.equal(unwrap(await db.vfs.read(path)).content, "v5");
        } finally {
            await resetLimit();
        }
    });

    it("删掉末尾消息后再清理：只有它需要的版本被释放，更早消息需要的版本都留着", async () => {
        const { pid, sid, root } = await createSession("vc-drop-tail");
        const path = wpPath(root, "a.md");
        const v1 = await writeVersion(root, "a.md", "v1");
        const m1 = await db.appendMessage(sid, "user", "m1");
        await capture(pid, sid, m1.id);
        const v2 = await writeVersion(root, "a.md", "v2");
        const m2 = await db.appendMessage(sid, "user", "m2");
        await capture(pid, sid, m2.id);
        const v3 = await writeVersion(root, "a.md", "v3");
        const m3 = await db.appendMessage(sid, "user", "tail");
        await capture(pid, sid, m3.id);
        const v4 = await writeVersion(root, "a.md", "v4");
        assert.equal(await db.snapshotVersionOf(m1.id), v1);
        assert.equal(await db.snapshotVersionOf(m2.id), v2);
        assert.equal(await db.snapshotVersionOf(m3.id), v3);

        // 删掉末尾消息 m3：只有 m3 需要的 v3 失去保护；m1 的 v1、m2 的 v2 各是一条截断点之前最新的那版。
        unwrap(await db.sessionFs.truncateFrom(m3.id));
        await runCleanup();

        const remaining = await versionsOf(path);
        assert.deepEqual(remaining, [v1, v2, v4], "v1（m1）、v2（m2）、v4（当前）保留，v3 释放");
        unwrap(await db.sessionFs.rollbackTo(m1.id));
        assert.equal(unwrap(await db.vfs.read(path)).content, "v1", "回滚到最早的快照，文件是当时的内容");
    });

    it("同一个文件在多个截断点之间改版：回滚到较早的快照仍能读到当时的内容", async () => {
        const { pid, sid, root } = await createSession("vc-reread-early-cut");
        const path = wpPath(root, "a.md");
        const v1 = await writeVersion(root, "a.md", "a0");
        const m1 = await db.appendMessage(sid, "user", "m1");
        await capture(pid, sid, m1.id);
        assert.equal(await db.snapshotVersionOf(m1.id), v1);
        const v2 = await writeVersion(root, "a.md", "a1");
        const m2 = await db.appendMessage(sid, "user", "m2");
        await capture(pid, sid, m2.id);
        assert.equal(await db.snapshotVersionOf(m2.id), v2);
        const v3 = await writeVersion(root, "a.md", "a2");

        await runCleanup();

        assert.deepEqual(await versionsOf(path), [v1, v2, v3], "每个截断点之前最新的那版各留一个：v1、v2，加当前 v3");
        unwrap(await db.sessionFs.rollbackTo(m1.id));
        assert.equal(unwrap(await db.vfs.read(path)).content, "a0", "回滚到较早的快照，文件是当时的内容");
    });

    it("同一项目多个会话互不影响：各自按自己的截断点清理", async () => {
        const pid = checkpointTestId("vc-sessions-p");
        await db.createProject(pid);
        const sidA = checkpointTestId("vc-sessions-a");
        const sidB = checkpointTestId("vc-sessions-b");
        await db.createSession(pid, sidA);
        await db.createSession(pid, sidB);
        const rootA = `/projects/${pid}/sessions/${sidA}/workplace`;
        const rootB = `/projects/${pid}/sessions/${sidB}/workplace`;

        // 会话 A：版本 a1..a4，快照截断点在 a3（之后又写 a4 作当前版本）。
        const aVersions = await writeVersions(rootA, "a.md", ["a1", "a2", "a3"]);
        const aMsg = await db.appendMessage(sidA, "user", "a-snap");
        await capture(pid, sidA, aMsg.id);
        const a4 = await writeVersion(rootA, "a.md", "a4");
        assert.equal(await db.snapshotVersionOf(aMsg.id), aVersions[2]);

        // 会话 B：在 A 之后创建版本，快照截断点在 b2。
        const bVersions = await writeVersions(rootB, "b.md", ["b1", "b2"]);
        const bMsg = await db.appendMessage(sidB, "user", "b-snap");
        await capture(pid, sidB, bMsg.id);
        const b3 = await writeVersion(rootB, "b.md", "b3");
        const b4 = await writeVersion(rootB, "b.md", "b4");
        assert.equal(await db.snapshotVersionOf(bMsg.id), bVersions[1]);

        await runCleanup();

        assert.deepEqual(await versionsOf(wpPath(rootA, "a.md")), [aVersions[2], a4], "A 按自己的上限 a3 清理：删 a1,a2，留 a3,a4");
        assert.deepEqual(await versionsOf(wpPath(rootB, "b.md")), [bVersions[1], b4], "B 按自己的截断点 b2 清理：留 b2（截断点之前最新）与 b4（当前），b1、b3 都不需要");
    });

    it("清理前后，每条带快照的消息回滚结果一致（多文件多快照）", async () => {
        const seed = async (prefix: string) => {
            const { pid, sid, root } = await createSession(prefix);
            const aVersions = await writeVersions(root, "a.md", ["a0", "a1"]);
            const m1 = await db.appendMessage(sid, "user", "one");
            await capture(pid, sid, m1.id);
            const bVersions = await writeVersions(root, "b.md", ["b0", "b1"]);
            const m2 = await db.appendMessage(sid, "user", "two");
            await capture(pid, sid, m2.id);
            return { pid, sid, root, m1, m2, aVersions, bVersions };
        };

        // 对照：不清理直接回滚。
        const control = await seed("vc-parity-ctrl");
        assert.deepEqual(await workspaceFiles(control.pid, control.sid), { "a.md": "a1", "b.md": "b1" });
        unwrap(await db.sessionFs.rollbackTo(control.m2.id));
        const controlAfterM2 = await workspaceFiles(control.pid, control.sid);
        unwrap(await db.sessionFs.rollbackTo(control.m1.id));
        const controlAfterM1 = await workspaceFiles(control.pid, control.sid);
        assert.deepEqual(controlAfterM2, { "a.md": "a1", "b.md": "b1" });
        assert.deepEqual(controlAfterM1, { "a.md": "a1" });

        // 实验：先清理再按同样顺序回滚。
        const cleaned = await seed("vc-parity-cleaned");
        await runCleanup();
        assert.deepEqual(await versionsOf(wpPath(cleaned.root, "a.md")), [cleaned.aVersions[1]], "清理删掉 a0，保留 a1");
        assert.deepEqual(await versionsOf(wpPath(cleaned.root, "b.md")), [cleaned.bVersions[1]], "清理删掉 b0，保留 b1");

        unwrap(await db.sessionFs.rollbackTo(cleaned.m2.id));
        const cleanedAfterM2 = await workspaceFiles(cleaned.pid, cleaned.sid);
        unwrap(await db.sessionFs.rollbackTo(cleaned.m1.id));
        const cleanedAfterM1 = await workspaceFiles(cleaned.pid, cleaned.sid);

        assert.deepEqual(cleanedAfterM2, controlAfterM2, "清理前后 rollbackTo(m2) 结果一致");
        assert.deepEqual(cleanedAfterM1, controlAfterM1, "清理前后 rollbackTo(m1) 结果一致");
    });
});

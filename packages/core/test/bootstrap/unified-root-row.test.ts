/**
 * bootstrap 种子段的统一路径树断言（T-LS1b，spec §8 / 变更点 9 / M3-15③）。
 *
 * - 新装库（内存库）根行由 bootstrap 种子段建出：path='/'、parent_path=''、
 *   directory、head_version=0（canonical DDL 只建表不插行）。
 * - 从 `/` 逐级 list 能走到 `/projects/{pid}/sessions/{sid}/workplace`
 *   （与迁移库同口径；项目/会话层目录行由业务链补建）。
 *
 * @module test/bootstrap/unified-root-row
 */

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { openCheckpointDb, checkpointTestId, type CheckpointDb } from "../helpers/checkpoint-db.js";
import { unwrap } from "../helpers/result-unwrap.js";

let db: CheckpointDb;
let projectId: string;
let sessionId: string;

before(async () => {
    db = await openCheckpointDb();
    projectId = checkpointTestId("root-proj");
    sessionId = checkpointTestId("root-sess");
    await db.createProject(projectId);
    await db.createSession(projectId, sessionId);
});
after(async () => {
    await db.conn.close();
});

describe("bootstrap 根行种子（T-LS1b）", () => {
    it("新装库建出根行 /（directory、parent_path 空串、head_version=0）", async () => {
        const found = await db.entryRepo.findByPath("/");
        assert.ok(found.ok && found.value != null, "根行 / 应由 bootstrap 种子段建出");
        assert.equal(found.value!.entryKind, "directory");
        const rows = await db.conn.query<{ parent_path: string; head_version: number }>("SELECT parent_path, head_version FROM vfs_entry WHERE path = '/'");
        assert.equal(rows[0]!.parent_path, "");
        assert.equal(Number(rows[0]!.head_version), 0);
    });

    it("从 / 逐级 list 能走到 /projects/{pid}/sessions/{sid}/workplace", async () => {
        // 业务链补齐本会话子树的目录行（writeWorkplaceFile 走 ParentDirs.ensure）。
        await db.writeWorkplaceFile(projectId, sessionId, "nav.md", "v1");
        const listed: string[] = ["/"];
        let dir = "/";
        for (const segment of ["projects", projectId, "sessions", sessionId, "workplace"]) {
            const entries = unwrap(await db.vfs.list(dir));
            const next = `${dir === "/" ? "" : dir}/${segment}`;
            assert.ok(entries.some((entry) => entry.path === next), `应在 ${dir} 列到 ${segment}（实际: ${entries.map((e) => e.path).join(", ")}）`);
            listed.push(next);
            dir = next;
        }
        assert.equal(listed.at(-1), `/projects/${projectId}/sessions/${sessionId}/workplace`);
        const files = unwrap(await db.vfs.list(dir));
        assert.ok(files.some((entry) => entry.path === `${dir}/nav.md`), "workplace 下能列到文件");
    });

    it("重复 bootstrap 幂等：根行不重复、不报错", async () => {
        const { NovelMasterBootstrap } = await import("../../src/internal/bootstrap/novel-master-bootstrap.js");
        await NovelMasterBootstrap.bootstrap(db.conn);
        const rows = await db.conn.query<{ n: number }>("SELECT COUNT(*) AS n FROM vfs_entry WHERE path = '/'");
        assert.equal(Number(rows[0]!.n), 1);
    });
});

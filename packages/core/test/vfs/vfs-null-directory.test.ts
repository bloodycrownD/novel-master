/**
 * T-NULL-DIR：目录行 content_hash 双 NULL；读路径不解 ContentStore、不泄漏 `"null"`。
 */
// 容器行抛出的错误是包侧血缘（harness 装配），身份断言必须用同血缘的 AppErrorOps，同 mcp-manager 修复。
import { AppErrorOps } from "@novel-master/core/common";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  readFileSync  } from "node:fs";
import {  fileURLToPath  } from "node:url";
import path from "node:path";
import {  SqliteVfsEntryRepository  } from "../../src/internal/domain/repository/vfs/impl/sqlite-vfs-entry.repository.js";
import {  TdbcTemplate  } from "../../src/internal/infra/tdbc/logic/tdbc-template.js";

import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";
import {  rejectsErr, unwrap  } from "../helpers/result-unwrap.js";

novelMasterTestFixture();

describe("directory NULL content contract", () => {

    it("T-NULL-DIR: insertDirectory 后 content_hash 为 NULL；条目读出的 contentHash 也是 null，目录读取报 IS_DIRECTORY", async () => {
        const ctx = getNovelMasterTestContext();
        const repo = new SqliteVfsEntryRepository(new TdbcTemplate(ctx.conn));
        const dir = `/null-dir-${testIsolationSuffix()}/d`;
        unwrap(await repo.insert({ path: dir, entryKind: "directory" }));

        const raw = await ctx.conn.query<{
            content_hash: string | null;
            entry_kind: string;
        }>(`SELECT content_hash, entry_kind FROM vfs_entry WHERE path = ?`, [dir]);
        assert.equal(raw.length, 1);
        assert.equal(raw[0]!.entry_kind, "directory");
        assert.equal(raw[0]!.content_hash, null);

        const entry = unwrap(await repo.queryByPath(dir));
        assert.ok(entry);
        assert.equal(entry!.entryKind, "directory");
        assert.equal(entry!.contentHash, null, "目录行没有正文指纹");

        const vfs = ctx.globalVfs();
        await rejectsErr(() => vfs.read(dir), (e: unknown) => {
            assert.ok(AppErrorOps.is(e, "VFS_IS_DIRECTORY"));
        });
    });

    it("T-NULL-DIR 负向：repo 源码禁止 String(row.content) / String(null) 伪串路径", () => {
        const here = path.dirname(fileURLToPath(import.meta.url));
        const entrySrc = readFileSync(path.resolve(here, "../../src/internal/domain/repository/vfs/impl/sqlite-vfs-entry.repository.ts"), "utf8");
        const revisionSrc = readFileSync(path.resolve(here, "../../src/internal/domain/repository/vfs/impl/sqlite-vfs-revision.repository.ts"), "utf8");
        assert.equal(entrySrc.includes("String(row.content)"), false);
        assert.equal(revisionSrc.includes("String(row.content)"), false);
        assert.equal(entrySrc.includes("String(null)"), false);
    });
});

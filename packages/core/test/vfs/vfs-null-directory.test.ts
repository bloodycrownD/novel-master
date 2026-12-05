/**
 * T-NULL-DIR：目录行 content_hash 双 NULL；读路径不解 ContentStore、不泄漏 `"null"`。
 */
import {  AppErrorOps  } from "../../src/errors/app-error.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  readFileSync  } from "node:fs";
import {  fileURLToPath  } from "node:url";
import path from "node:path";
import {  SqliteVfsEntryRepository  } from "@/domain/vfs/repositories/impl/sqlite-vfs-entry.repository.js";

import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";
import {  rejectsErr, unwrap  } from "../helpers/result-unwrap.js";

novelMasterTestFixture();

describe("directory NULL content contract", () => {

    it("T-NULL-DIR: insertDirectory 后 content_hash 为 NULL；读不解 blob、不泄漏伪串", async () => {
        const ctx = getNovelMasterTestContext();
        const repo = new SqliteVfsEntryRepository(ctx.conn);
        const dir = `/null-dir-${testIsolationSuffix()}/d`;
        unwrap(await repo.insertDirectory(dir));

        const raw = await ctx.conn.query<{
            content_hash: string | null;
            entry_kind: string;
        }>(`SELECT content_hash, entry_kind FROM vfs_entry WHERE path = ?`, [dir]);
        assert.equal(raw.length, 1);
        assert.equal(raw[0]!.entry_kind, "directory");
        assert.equal(raw[0]!.content_hash, null);

        const entry = unwrap(await repo.findByPath(dir));
        assert.ok(entry);
        assert.equal(entry!.entryKind, "directory");
        assert.equal(entry!.content, "");
        assert.notEqual(entry!.content, "null");

        const vfs = ctx.globalVfs();
        await rejectsErr(() => vfs.read(dir), (e: unknown) => {
            assert.ok(AppErrorOps.is(e, "VFS_IS_DIRECTORY"));
        });
    });

    it("T-NULL-DIR 负向：repo 源码禁止 String(row.content) / String(null) 伪串路径", () => {
        const here = path.dirname(fileURLToPath(import.meta.url));
        const entrySrc = readFileSync(
            path.resolve(
                here,
                "../../src/domain/vfs/repositories/impl/sqlite-vfs-entry.repository.ts",
            ),
            "utf8",
        );
        const revisionSrc = readFileSync(
            path.resolve(
                here,
                "../../src/domain/vfs/repositories/impl/sqlite-vfs-revision.repository.ts",
            ),
            "utf8",
        );
        assert.equal(entrySrc.includes("String(row.content)"), false);
        assert.equal(revisionSrc.includes("String(row.content)"), false);
        assert.equal(entrySrc.includes("String(null)"), false);
    });
});

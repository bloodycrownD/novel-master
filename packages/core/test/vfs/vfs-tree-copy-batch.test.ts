/**
 * VfsTreeManager.copy（整树拷贝）定向测试：
 *
 * - 拷贝后目标条目的 content_hash 与源一致；拷贝当场给新文件各记一版（来源 user），
 *   所以共享 blob 被且只被目标的这一条版本行引用（ref_count = 1，日常写入不记版本）。
 * - 目标每个文件恰有 1 条 revision，且 entry 的 head_version 与 (path, version) 精确命中。
 *
 * 旧的整段替换（删除侧、excludePrefixes、逐文件检查点 / 中断）、头部版本补种管理器、
 * 内容仓储的 ensureBlob 回退合同都已不在，对应用例已删除。
 *
 * @module test/vfs/vfs-tree-copy-batch
 */
import {  unwrap  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import { Hash } from "@/api/common/util/hash.js";
import { TdbcTemplate } from "../../src/internal/infra/tdbc/logic/tdbc-template.js";
import {  SqliteVfsEntryRepository  } from "@/internal/domain/repository/vfs/impl/sqlite-vfs-entry.repository.js";
import {  SqliteVfsRevisionRepository  } from "@/internal/domain/repository/vfs/impl/sqlite-vfs-revision.repository.js";
import {  getInternalRow  } from "../helpers/fresh-core.js";
import { getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";

novelMasterTestFixture();

/** 查询 blob 行 ref_count。 */
async function blobRefCount(contentHash: string): Promise<number> {
    const ctx = getNovelMasterTestContext();
    const rows = await ctx.conn.query<{ ref_count: number }>(
        `SELECT ref_count FROM vfs_content_blob WHERE content_hash = ?`,
        [contentHash],
    );
    assert.equal(rows.length, 1, `blob 行应存在: ${contentHash}`);
    return Number(rows[0]!.ref_count);
}

describe("VfsTreeManager.copy", () => {
    it("拷贝 project → session：目标 content_hash 与源一致，共享 blob 被目标版本行引用一次", async () => {
        const ctx = getNovelMasterTestContext();
        const suffix = testIsolationSuffix();
        const project = unwrap(await ctx.projects.create(`p-${suffix}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const fromRoot = `/projects/${project.id}/workplace`;
        const toRoot = `/projects/${project.id}/sessions/${session.id}/workplace`;

        const projectVfs = ctx.projectVfs(project.id);
        await projectVfs.write(`${fromRoot}/shared.txt`, `shared-${suffix}`);
        await projectVfs.write(`${fromRoot}/other.txt`, `other-${suffix}`);
        unwrap(await projectVfs.mkdir(`${fromRoot}/sub`));
        await projectVfs.write(`${fromRoot}/sub/nested.txt`, `nested-${suffix}`);

        const hashShared = Hash.sha256Hex(`shared-${suffix}`);
        const hashOther = Hash.sha256Hex(`other-${suffix}`);
        const hashNested = Hash.sha256Hex(`nested-${suffix}`);

        unwrap(await getInternalRow("vfsTreeManager").copy({ from: fromRoot, to: toRoot }));

        // 目标 entry：content_hash 与源一致
        const entryRepo = new SqliteVfsEntryRepository(new TdbcTemplate(ctx.conn));
        const headers = unwrap(await entryRepo.queryByPaths([`${toRoot}/shared.txt`, `${toRoot}/other.txt`, `${toRoot}/sub/nested.txt`]));
        assert.equal(headers.get(`${toRoot}/shared.txt`)?.contentHash, hashShared);
        assert.equal(headers.get(`${toRoot}/other.txt`)?.contentHash, hashOther);
        assert.equal(headers.get(`${toRoot}/sub/nested.txt`)?.contentHash, hashNested);

        // 拷贝给目标文件各记一版，共享 blob 只被这一条版本行引用
        assert.equal(await blobRefCount(hashShared), 1);
        assert.equal(await blobRefCount(hashOther), 1);
        assert.equal(await blobRefCount(hashNested), 1);
    });

    it("拷贝后目标每文件恰有 1 条 revision，head_version 与 (path, version) 精确命中", async () => {
        const ctx = getNovelMasterTestContext();
        const suffix = testIsolationSuffix();
        const project = unwrap(await ctx.projects.create(`p-${suffix}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const fromRoot = `/projects/${project.id}/workplace`;
        const toRoot = `/projects/${project.id}/sessions/${session.id}/workplace`;

        const projectVfs = ctx.projectVfs(project.id);
        await projectVfs.write(`${fromRoot}/a.txt`, `a-${suffix}`);
        await projectVfs.write(`${fromRoot}/b.txt`, `b-${suffix}`);

        unwrap(await getInternalRow("vfsTreeManager").copy({ from: fromRoot, to: toRoot }));

        const template = new TdbcTemplate(ctx.conn);
        const revisionRepo = new SqliteVfsRevisionRepository(template);
        const entries = new SqliteVfsEntryRepository(template);
        const heads = unwrap(await entries.queryByPrefix({ pathPrefix: toRoot, entryKind: "file" }));
        assert.equal(heads.length, 2);

        for (const head of heads) {
            const versions = unwrap(await revisionRepo.list({ path: head.path }));
            assert.equal(versions.length, 1, `path ${head.path} 应恰有 1 条 revision`);
            assert.equal(versions[0]!.version, head.version, "唯一一条版本行应就是 head");
            assert.equal(versions[0]!.source, "user");
            assert.ok(unwrap(await revisionRepo.list({ path: head.path, version: head.version }))[0] != null);
        }
    });
});


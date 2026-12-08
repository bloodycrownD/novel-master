/**
 * tree-copy 批量快慢路径直接单测：
 *
 * - T-BATCH-1 快路径：project workplace → session workplace 一次 replaceSubtree，
 *   断言目标 entry content_hash 正确、共享 blob ref_count = 2（源 revision 1 + 目标种子 revision 1）。
 * - T-BATCH-2 慢路径 / 缺失 blob：删除某 blob 行并清空进程内解压产物层
 *   （否则正文可从内存层复原、缺失不可观测）后再 copy，走慢路径失败
 *   （scanContents 或 ensureBlob 抛错），且事务回滚、目标不落半套 entry。
 * - T-BATCH-3 seed 批量：replaceSubtree 后 target 每文件恰好 1 条 revision；
 *   统一路径模型下「已存在跳过」的防重随全局发号退役（变更点 14），
 *   同链不双建由单一执行点纪律保证。
 * - T-BATCH-4 ensureBlob 合同：blob 缺失且无可回退明文时抛错。
 *
 * 统一路径模型：端点 pathPrefix 是全树绝对路径；excludePrefixes 同坐标系。
 *
 * @module test/vfs/vfs-tree-copy-batch
 */
import {  unwrap  } from "../helpers/result-unwrap.js";
import {  outcomeValue  } from "../helpers/outcome-value.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  SqliteVfsContentStore  } from "@/internal/domain/repo/vfs/impl/sqlite-vfs-content-store.repository.js";
import { Hash } from "@/api/common/hash.js";
import {  SqliteVfsEntryRepository  } from "@/internal/domain/repo/vfs/impl/sqlite-vfs-entry.repository.js";
import {  SqliteVfsRevisionRepository  } from "@/internal/domain/repo/vfs/impl/sqlite-vfs-revision.repository.js";
import {  VfsTreeCopy  } from "@/internal/domain/manager/vfs/vfs-tree-copy.manager.js";
import {  LiveHeadRevisionSeeder  } from "@/internal/domain/manager/vfs/seed-live-head-revisions.manager.js";
import {  decodedContentCache  } from "@/internal/infra/content-cache/logic/decoded-content-cache.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";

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

describe("replaceVfsSubtree 快慢路径 / copyVfsTree 批量", () => {
    it("T-BATCH-1 快路径：project → session 拷贝，content_hash 正确且共享 blob ref_count=2", async () => {
        const ctx = getNovelMasterTestContext();
        const suffix = testIsolationSuffix();
        const project = unwrap(await ctx.projects.create(`p-${suffix}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const fromRoot = `/projects/${project.id}/workplace`;
        const toRoot = `/projects/${project.id}/sessions/${session.id}/workplace`;

        const projectVfs = ctx.projectVfs(project.id);
        // 三份本文互不相同，各自共享 blob 只在「源 + 目标」各被一条 revision 引用 → ref_count=2
        await projectVfs.write(`${fromRoot}/shared.txt`, `shared-${suffix}`);
        await projectVfs.write(`${fromRoot}/other.txt`, `other-${suffix}`);
        unwrap(await projectVfs.mkdir(`${fromRoot}/sub`));
        await projectVfs.write(`${fromRoot}/sub/nested.txt`, `nested-${suffix}`);

        const hashShared = Hash.sha256Hex(`shared-${suffix}`);
        const hashOther = Hash.sha256Hex(`other-${suffix}`);
        const hashNested = Hash.sha256Hex(`nested-${suffix}`);

        await ctx.conn.transaction(async (tx) => {
            const vfs = new SqliteVfsEntryRepository(tx);
            const revisions = new SqliteVfsRevisionRepository(tx);
            outcomeValue(await VfsTreeCopy.replaceSubtree({
	repo: vfs,
	from: { pathPrefix: fromRoot },
	to: { pathPrefix: toRoot },
 revisions, contentStore: new SqliteVfsContentStore(tx) ,
}));
        });

        // 目标 entry：content_hash 与源一致
        const vfsCheck = new SqliteVfsEntryRepository(ctx.conn);
        assert.equal(
            (unwrap(await vfsCheck.findContentHash(`${toRoot}/shared.txt`)))!,
            hashShared,
        );
        assert.equal(
            (unwrap(await vfsCheck.findContentHash(`${toRoot}/other.txt`)))!,
            hashOther,
        );
        assert.equal(
            (unwrap(await vfsCheck.findContentHash(`${toRoot}/sub/nested.txt`)))!,
            hashNested,
        );

        // 共享 blob：源+目标 各一条 revision 引用 → ref_count = 2
        assert.equal(await blobRefCount(hashShared), 2);
        assert.equal(await blobRefCount(hashOther), 2);
        assert.equal(await blobRefCount(hashNested), 2);
    });

    it("T-BATCH-2 缺失 blob：慢路径失败且事务回滚，目标不落半套 entry", async () => {
        const ctx = getNovelMasterTestContext();
        const suffix = testIsolationSuffix();
        const project = unwrap(await ctx.projects.create(`p-${suffix}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const fromRoot = `/projects/${project.id}/workplace`;
        const toRoot = `/projects/${project.id}/sessions/${session.id}/workplace`;

        const projectVfs = ctx.projectVfs(project.id);
        await projectVfs.write(`${fromRoot}/a.txt`, `a-${suffix}`);
        await projectVfs.write(`${fromRoot}/b.txt`, `b-${suffix}`);

        const hashA = Hash.sha256Hex(`a-${suffix}`);

        // 第一次正常拷贝（源→目标）
        await ctx.conn.transaction(async (tx) => {
            const vfs = new SqliteVfsEntryRepository(tx);
            const revisions = new SqliteVfsRevisionRepository(tx);
            outcomeValue(await VfsTreeCopy.replaceSubtree({
	repo: vfs,
	from: { pathPrefix: fromRoot },
	to: { pathPrefix: toRoot },
 revisions, contentStore: new SqliteVfsContentStore(tx) ,
}));
        });

        // 手动删掉 /a.txt 的 blob 行，破坏源侧可回退明文
        await ctx.conn.execute(
            `DELETE FROM vfs_content_blob WHERE content_hash = ?`,
            [hashA],
        );

        // 进程内解压产物层（infra/content-cache）按内容哈希供正文：第一次拷贝
        // 已把 a.txt 读进池，不清池的话第二次 replace 能从内存里把正文复原、
        // 「源侧明文不可回退」这个前提就不成立（缺失失败不可观测）。本用例要
        // 验的是那个前提下的失败与回滚，故先把池清成冷态。
        decodedContentCache.clear();

        // 第二次 replace（走慢路径）：scanContents/ensureBlob 缺失即抛，事务应回滚
        await assert.rejects(
            () =>
                ctx.conn.transaction(async (tx) => {
                    const vfs = new SqliteVfsEntryRepository(tx);
                    outcomeValue(await VfsTreeCopy.replaceSubtree({
	repo: vfs,
	from: { pathPrefix: fromRoot },
	to: { pathPrefix: toRoot },
                            contentStore: new SqliteVfsContentStore(tx),
}));
                }),
        );

        // 事务回滚：第二次 replace 先删目标又拷贝失败，整体应回滚到第一次拷贝的完整状态
        const vfsCheck = new SqliteVfsEntryRepository(ctx.conn);
        assert.equal(
            (unwrap(await vfsCheck.findContentHash(`${toRoot}/a.txt`)))!,
            hashA,
            "回滚后 /a.txt 应保留（带正文 hash，而非半套缺失）",
        );
        assert.equal(
            (unwrap(await vfsCheck.findContentHash(`${toRoot}/b.txt`)))!,
            Hash.sha256Hex(`b-${suffix}`),
            "回滚后 /b.txt 应保留",
        );
        // 回滚后已删的 blob 行仍保持缺失（未因拷贝把脏 hash 拉回来）
        const rows = await ctx.conn.query<{ content_hash: string }>(
            `SELECT content_hash FROM vfs_content_blob WHERE content_hash = ?`,
            [hashA],
        );
        assert.equal(rows.length, 0);
    });

    it("T-S9 中途 abort：返回 Outcome.cancelled 并停止，已复制文件保持完整（无半写）", async () => {
        const ctx = getNovelMasterTestContext();
        const suffix = testIsolationSuffix();
        const project = unwrap(await ctx.projects.create(`p-${suffix}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const sourceRoot = `/projects/${project.id}/workplace`;
        const targetRoot = `/projects/${project.id}/sessions/${session.id}/workplace`;
        const sourceVfs = ctx.projectVfs(project.id);
        const targetVfs = ctx.sessionVfs(project.id, session.id);
        const names = ["a.txt", "b.txt", "c.txt"];
        const newBodies = new Map<string, string>();
        const oldBodies = new Map<string, string>();
        for (const name of names) {
            const sourcePath = `${sourceRoot}/src/${name}`;
            const targetPath = `${targetRoot}/dst/${name}`;
            const body = `new-${name}-${suffix}`;
            newBodies.set(targetPath, body);
            await sourceVfs.write(sourcePath, body);
            // 目标预置同名文件 → 快路径走逐条 update 分支，每个文件一次检查点。
            const old = `old-${name}-${suffix}`;
            oldBodies.set(targetPath, old);
            await targetVfs.write(targetPath, old);
        }
        let calls = 0;
        const outcome = await VfsTreeCopy.copyTree({
	repo: new SqliteVfsEntryRepository(ctx.conn),
	from: { pathPrefix: `${sourceRoot}/src` },
	to: { pathPrefix: `${targetRoot}/dst` },
                contentStore: new SqliteVfsContentStore(ctx.conn),
                hooks: {
                    // 第 1 次在批量 INSERT 前，第 2 次起逐文件；第 3 次命中中断。
                    checkpoint: () => (++calls >= 3 ? { kind: "cancelled", reason: "user-stop" } : null),
                },
});
        assert.deepEqual(outcome, { kind: "cancelled", reason: "user-stop" }, "中途 abort 必须返回 Outcome.cancelled");
        assert.ok(calls >= 3, "检查点必须在逐文件边界真实触发");
        let updated = 0;
        for (const [path, old] of oldBodies) {
            const content = unwrap(await targetVfs.read(path)).content;
            // 单文件原子：每份目标要么完整旧文、要么完整新文，不得出现半写。
            assert.ok(content === newBodies.get(path) || content === old, `${path} 必须是完整旧文或完整新文`);
            if (content === newBodies.get(path)) updated += 1;
        }
        assert.ok(updated > 0, "中断前已复制的文件应保留完整新文");
        assert.ok(updated < names.length, "中断后必须停止，剩余文件不得继续复制");
    });

    it("T-BATCH-3 seed 批量：首遍每文件 1 条 revision；全局发号下防重退役、重复 seed 会追加", async () => {
        const ctx = getNovelMasterTestContext();
        const suffix = testIsolationSuffix();
        const project = unwrap(await ctx.projects.create(`p-${suffix}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const fromRoot = `/projects/${project.id}/workplace`;
        const toRoot = `/projects/${project.id}/sessions/${session.id}/workplace`;

        const projectVfs = ctx.projectVfs(project.id);
        await projectVfs.write(`${fromRoot}/a.txt`, `a-${suffix}`);
        await projectVfs.write(`${fromRoot}/b.txt`, `b-${suffix}`);
        await ctx.conn.transaction(async (tx) => {
            const vfs = new SqliteVfsEntryRepository(tx);
            const revisions = new SqliteVfsRevisionRepository(tx);
            outcomeValue(await VfsTreeCopy.replaceSubtree({
	repo: vfs,
	from: { pathPrefix: fromRoot },
	to: { pathPrefix: toRoot },
 revisions, contentStore: new SqliteVfsContentStore(tx) ,
}));
        });

        const revisionRepo = new SqliteVfsRevisionRepository(ctx.conn);
        const entries = new SqliteVfsEntryRepository(ctx.conn);
        const heads = await entries.listFileHeadsUnderPrefix(`${toRoot}/`);
        assert.equal(heads.length, 2);

        // 目标每文件恰 1 条 revision，head_version 与 (path, version) 精确命中
        for (const head of heads) {
            const versions = await revisionRepo.listByPath(head.path);
            const matched = versions.filter((v) => v.version === head.headVersion);
            assert.equal(matched.length, 1, `path ${head.path} 的 head 应有且仅有 1 条 revision`);
            const meta = await revisionRepo.findMetaByPathAndVersion(
                head.path,
                head.headVersion,
            );
            assert.ok(meta);
        }

        const blobAE = unwrap(await entries.findContentHash(`${toRoot}/a.txt`));
        const beforeRef = await blobRefCount(blobAE!);

        // 全局发号下「(entryId,version) 已存在跳过」的防重天然失效（变更点 14）：
        // 重复 seed 是**会追加版本**的行为，同链不双建由单一执行点纪律保证。
        // 这里锁新契约：reseed 返回 2（两文件各追加一条），blob ref_count 相应 +1。
        const reseeded = unwrap(await LiveHeadRevisionSeeder.seedUnderPrefix({ entryRepo: entries, revisionRepo: revisionRepo, pathPrefix: toRoot, source: "system" }));
        assert.equal(reseeded, 2);
        assert.equal(await blobRefCount(blobAE!), beforeRef + 1);
    });

    it("T-BATCH-4 ensureBlob：blob 缺失且无可回退明文时抛错", async () => {
        const ctx = getNovelMasterTestContext();
        const store = new SqliteVfsContentStore(ctx.conn);
        const plain = `ghost-${testIsolationSuffix()}`;
        const hash = await store.put(plain);
        // 删除后 ensureBlob(缺, null) 必须抛
        await ctx.conn.execute(`DELETE FROM vfs_content_blob WHERE content_hash = ?`, [hash]);
        await assert.rejects(() => store.ensureBlob(hash, null), /vfs_content_blob 缺失且无可回退明文/);
        // 有明文时回退 put 应恢复成功
        await assert.doesNotReject(() => store.ensureBlob(hash, plain));
        assert.equal(unwrap(await store.get(hash)), plain);
    });
});

/** 查询指定路径的全部 revision（version → status），按新表形态对账。 */
async function revisionsByPath(
    ctx: ReturnType<typeof getNovelMasterTestContext>,
    path: string,
): Promise<Array<{ version: number; status: string }>> {
    const rows = await ctx.conn.query<{ version: number; status: string }>(
        `SELECT version, status FROM vfs_revision WHERE path = ? ORDER BY version`,
        [path],
    );
    return rows.map((r) => ({ version: Number(r.version), status: String(r.status) }));
}

describe("replaceVfsSubtree excludePrefixes（隔离豁免，T-SK1）", () => {
    it("T-EXCL-1 删除侧：排除前缀下 entry 不删、revision 不变，其余照常替换", async () => {
        const ctx = getNovelMasterTestContext();
        const suffix = testIsolationSuffix();
        const project = unwrap(await ctx.projects.create(`p-${suffix}`));
        const projectRoot = `/projects/${project.id}/workplace`;
        const globalRoot = "/workplace";

        const pvfs = ctx.projectVfs(project.id);
        // 技能文件写两次 → 两版 revision（历史旧版 + live head）
        const skillPath = `${projectRoot}/meta/skills/foo/SKILL.md`;
        await pvfs.write(skillPath, `skill-v1-${suffix}`);
        await pvfs.write(skillPath, `skill-v2-${suffix}`, { versionCheck: false });
        await pvfs.write(`${projectRoot}/p.md`, `p-${suffix}`);

        const entryRepo = new SqliteVfsEntryRepository(ctx.conn);
        const skillEntry = unwrap(await entryRepo.findByPath(skillPath));
        assert.ok(skillEntry != null);
        const revisionsBefore = await revisionsByPath(ctx, skillPath);
        assert.equal(revisionsBefore.length, 2, "技能文件应有 v1/v2 两条 revision");
        const skillHash = Hash.sha256Hex(`skill-v2-${suffix}`);
        assert.equal(await blobRefCount(skillHash), 1, "live head revision 引用技能 blob");

        // global workplace 不含 meta/skills，replace 后其余路径照常被替换
        await ctx.globalVfs().write(`${globalRoot}/g-${suffix}.md`, `g-${suffix}`);
        await ctx.conn.transaction(async (tx) => {
            outcomeValue(await VfsTreeCopy.replaceSubtree({
	repo: new SqliteVfsEntryRepository(tx),
	from: { pathPrefix: globalRoot },
	to: { pathPrefix: projectRoot },
                    revisions: new SqliteVfsRevisionRepository(tx),
                    contentStore: new SqliteVfsContentStore(tx),
                    excludePrefixes: [`${projectRoot}/meta/skills`],
}));
        });

        // 排除前缀：entry 保留、内容不变、revision 不变
        const skillAfter = unwrap(await entryRepo.findByPath(skillPath));
        assert.ok(skillAfter != null, "排除前缀下 entry 不应被删除");
        assert.equal(
            unwrap(await entryRepo.findContentHash(skillPath)),
            skillHash,
            "技能文件内容应保持不变",
        );
        assert.deepEqual(
            await revisionsByPath(ctx, skillPath),
            revisionsBefore,
            "排除前缀下 revision 行应完全不变（历史旧版不被 GC）",
        );
        assert.equal(await blobRefCount(skillHash), 1, "技能 blob 的 ref_count 不应变化");

        // 其余路径照常替换：/p.md 被删、/g.md 被拷入并 seed
        assert.equal(unwrap(await entryRepo.findByPath(`${projectRoot}/p.md`)), null, "/p.md 应被替换删除");
        assert.ok(
            unwrap(await entryRepo.findByPath(`${projectRoot}/g-${suffix}.md`)),
            "非排除前缀的文件应被拷入",
        );
    });

    it("T-EXCL-2 拷贝侧：源排除前缀下条目不随拷贝镜像到目标", async () => {
        const ctx = getNovelMasterTestContext();
        const suffix = testIsolationSuffix();
        const project = unwrap(await ctx.projects.create(`p-${suffix}`));
        const projectRoot = `/projects/${project.id}/workplace`;
        const globalRoot = "/workplace";

        // global 技能域有内容：拷贝时不应镜像到 project（write 自动建父目录链）
        const gvfs = ctx.globalVfs();
        await gvfs.write(`${globalRoot}/g-${suffix}.md`, `g-${suffix}`);
        await gvfs.write(`${globalRoot}/meta/skills-${suffix}/bar/SKILL.md`, `bar-${suffix}`);
        await gvfs.write(`${globalRoot}/meta/skills-${suffix}/bar/references/timeline.md`, `timeline-${suffix}`);

        await ctx.conn.transaction(async (tx) => {
            outcomeValue(await VfsTreeCopy.replaceSubtree({
	repo: new SqliteVfsEntryRepository(tx),
	from: { pathPrefix: globalRoot },
	to: { pathPrefix: projectRoot },
                    revisions: new SqliteVfsRevisionRepository(tx),
                    contentStore: new SqliteVfsContentStore(tx),
                    excludePrefixes: [`${globalRoot}/meta/skills-${suffix}`],
}));
        });

        const entryRepo = new SqliteVfsEntryRepository(ctx.conn);
        const paths = await entryRepo.listAllPaths();
        const projectPaths = paths.filter((p) => p.startsWith(`${projectRoot}/`));
        assert.ok(
            projectPaths.every((p) => !p.startsWith(`${projectRoot}/meta/skills-${suffix}`)),
            `project 不应镜像 global 技能目录，实际：${projectPaths.join(", ")}`,
        );
        assert.ok(
            projectPaths.includes(`${projectRoot}/g-${suffix}.md`),
            "非排除前缀的文件应照常拷贝",
        );
    });

    it("T-EXCL-3 seed 侧：排除前缀下缺失的 head revision 不被补种，其余照常补种", async () => {
        const ctx = getNovelMasterTestContext();
        const suffix = testIsolationSuffix();
        const project = unwrap(await ctx.projects.create(`p-${suffix}`));
        const projectRoot = `/projects/${project.id}/workplace`;
        const globalRoot = "/workplace";

        const pvfs = ctx.projectVfs(project.id);
        const skillPath = `${projectRoot}/meta/skills/foo/SKILL.md`;
        await pvfs.write(skillPath, `skill-${suffix}`);
        // 对照文件写在 global 源：replace 后会被删除重拷（新 entry）并 seed
        const keepPath = `${globalRoot}/keep-${suffix}.md`;
        await ctx.globalVfs().write(keepPath, `keep-${suffix}`);

        // 人为删掉技能文件的 head revision，模拟排除前缀下 head revision 意外缺失
        // （不动 global 对照文件，避免破坏源侧 blob 链）
        const entryRepo = new SqliteVfsEntryRepository(ctx.conn);
        const skillEntry = unwrap(await entryRepo.findByPath(skillPath));
        assert.ok(skillEntry != null);
        await ctx.conn.execute(`DELETE FROM vfs_revision WHERE path = ?`, [
            skillPath,
        ]);

        await ctx.globalVfs().write(`${globalRoot}/g-${suffix}.md`, `g-${suffix}`);
        await ctx.conn.transaction(async (tx) => {
            outcomeValue(await VfsTreeCopy.replaceSubtree({
	repo: new SqliteVfsEntryRepository(tx),
	from: { pathPrefix: globalRoot },
	to: { pathPrefix: projectRoot },
                    revisions: new SqliteVfsRevisionRepository(tx),
                    contentStore: new SqliteVfsContentStore(tx),
                    excludePrefixes: [`${projectRoot}/meta/skills`],
}));
        });

        // /keep.md 被 sweep（删除+重拷）后 seed 补种（重拷后是新 entry，需重查）；
        // 排除前缀下的技能 entry 未被触碰，其缺失的 head revision 也不补种（seed 随排除跳过）。
        const keepPathAfter = `${projectRoot}/keep-${suffix}.md`;
        const keepEntryAfter = unwrap(await entryRepo.findByPath(keepPathAfter));
        assert.ok(keepEntryAfter != null);
        const keepRefs = await revisionsByPath(ctx, keepPathAfter);
        assert.ok(keepRefs.length >= 1, "/keep.md 重拷后 head revision 应被 seed");
        const skillRefs = await revisionsByPath(ctx, skillPath);
        assert.equal(
            skillRefs.length,
            0,
            "排除前缀下缺失的 head revision 不应被补种",
        );
        const skillRows = await ctx.conn.query<{ n: number }>(
            `SELECT COUNT(*) AS n FROM vfs_entry WHERE path = ?`,
            [skillPath],
        );
        assert.equal(Number(skillRows[0]!.n), 1, "技能 entry 本身应保留");
    });

    it("T-EXCL-4 默认不传 excludePrefixes 时行为不变（排除前缀下条目照常替换）", async () => {
        const ctx = getNovelMasterTestContext();
        const suffix = testIsolationSuffix();
        const project = unwrap(await ctx.projects.create(`p-${suffix}`));
        const projectRoot = `/projects/${project.id}/workplace`;
        const globalRoot = "/workplace";

        const pvfs = ctx.projectVfs(project.id);
        const skillPath = `${projectRoot}/meta/skills/foo/SKILL.md`;
        await pvfs.write(skillPath, `skill-${suffix}`);
        await pvfs.write(`${projectRoot}/p.md`, `p-${suffix}`);
        await ctx.globalVfs().write(`${globalRoot}/g-${suffix}.md`, `g-${suffix}`);

        await ctx.conn.transaction(async (tx) => {
            outcomeValue(await VfsTreeCopy.replaceSubtree({
	repo: new SqliteVfsEntryRepository(tx),
	from: { pathPrefix: globalRoot },
	to: { pathPrefix: projectRoot },
                    revisions: new SqliteVfsRevisionRepository(tx),
                    contentStore: new SqliteVfsContentStore(tx),
}));
        });

        const entryRepo = new SqliteVfsEntryRepository(ctx.conn);
        assert.equal(
            unwrap(await entryRepo.findByPath(skillPath)),
            null,
            "不传 excludePrefixes 时排除前缀下条目应照常被删除（现行为不变）",
        );
        assert.equal(unwrap(await entryRepo.findByPath(`${projectRoot}/p.md`)), null);
        assert.ok(unwrap(await entryRepo.findByPath(`${projectRoot}/g-${suffix}.md`)));
    });
});

import {  outcomeValue  } from "../helpers/outcome-value.js";
import {  unwrap  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import { TextBlocks } from "@novel-master/core/model/chat";
import {  MissingRevisions  } from "../../src/internal/domain/manager/message-checkpoint/detect-missing-revisions.manager.js";
import { CoreContainer } from "../../src/api/registry/core-container.js";
import {  RevisionAwareVfsManager  } from "../../src/internal/domain/manager/vfs/revision-aware.manager.js";
import {  VfsManager  } from "../../src/internal/domain/manager/vfs/vfs.manager.js";
import {  SqliteVfsEntryRepository  } from "../../src/internal/domain/repository/vfs/impl/sqlite-vfs-entry.repository.js";
import {  RestorePathOps  } from "../../src/internal/domain/manager/message-checkpoint/restore-path.manager.js";
import type {  RestorePathPrefetch  } from "../../src/internal/domain/manager/message-checkpoint/restore-path-model.manager.js";
import type { VfsContentStore } from "../../src/internal/domain/repository/vfs/port/vfs-content-store.port.js";
import {  SqliteVfsRevisionRepository  } from "../../src/internal/domain/repository/vfs/impl/sqlite-vfs-revision.repository.js";
import type { VfsRevisionPort } from "../../src/internal/domain/repository/vfs/port/vfs-revision.port.js";
import type { VfsRestorePort } from "@/internal/domain/manager/message-checkpoint/restore-path-model.manager.js";
import {  memoryContentStore  } from "../helpers/memory-content-store.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";
import { Transactional } from "../../src/internal/infra/tdbc/transactional.js";

novelMasterTestFixture();

/** 若被调用则测试失败，用于断言未触发正文解压。 */
function createNoGetContentStore(): VfsContentStore {
    return {
        put: async (plain: string) => `hash-${plain.length}`,
        get: async () => {
            throw new Error("meta 点查不应解压正文");
        },
        gc: async () => 0,
        ensureBlob: async () => undefined,
        size: async () => 0,
    };
}

describe("rollback version short-circuit（(path, version) 寻址形态）", () => {
    it("findByPathAndVersion：有行即命中，且 meta 点查不解压 blob", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        // findByPathAndVersion 返回正文（经 blob resolve），用内存 store 落真 blob。
        const store = memoryContentStore();
        const revisions = new SqliteVfsRevisionRepository(ctx.conn, store);

        // 全局发号续号（bootstrap 启动段已占用前面的号）。
        const max = await revisions.selectMaxVersion();
        const hash = await store.put("blob-body");
        await revisions.append({ version: max + 1, path: "/blob-only.md", status: "active", mtimeMs: 1, source: "system", contentHash: hash });

        assert.ok((await revisions.findByPathAndVersion("/blob-only.md", max + 1)).value != null);
        assert.equal((await revisions.findByPathAndVersion("/blob-only.md", max + 2)).value, null);
        // meta 点查只读 status/content_hash，不触正文 store（no-get store 注入下点查照常工作）。
        const metaOnly = new SqliteVfsRevisionRepository(ctx.conn, createNoGetContentStore());
        const meta = await metaOnly.findMetaByPathAndVersion("/blob-only.md", max + 1);
        assert.equal(meta?.status, "active");
    });

    it("MissingRevisions.findPointers：用批量 findMetasByPathVersions 而非逐条点查", async () => {
        let findCalls = 0;
        let batchCalls = 0;
        const revisionRepo: VfsRevisionPort = {
            selectMaxVersion: async () => 0,
            append: async () => undefined,
            findByPathAndVersion: async () => {
                throw new Error("不应逐条 findByPathAndVersion");
            },
            findMetaByPathAndVersion: async () => {
                findCalls++;
                return null;
            },
            findMetasByPathVersions: async (pairs) => {
                batchCalls++;
                return new Map([[`${pairs[0]!.path}:${pairs[0]!.version}`, { status: "active", contentHash: null }]]);
            },
            listByPath: async () => [],
            maxVersionUnderPrefix: async () => 0,
            deleteByVersions: async () => undefined,
            deleteUnderPrefix: async () => undefined,
        };
        // 测试接缝收成仓储类（D.2 测试钩子形态）：构造只收连接，返回上面的计数假件。
        const revisionRepoClass = class {
            constructor(_conn: never) {
                return revisionRepo;
            }
        } as never;

        const missing = unwrap(await new MissingRevisions().findPointers({ targetTree: new Map([["/a.md", 1]]), pathsToReconcile: ["/a.md"], revisionRepoClass }));

        assert.deepEqual(missing, []);
        assert.equal(batchCalls, 1);
        assert.equal(findCalls, 0);
    });

    it("RestorePath.restoreToRevision：prefetch 命中时零逐条 findMeta / findContentHash", async () => {
        let findMetaCalls = 0;
        let findFullCalls = 0;
        let findHashCalls = 0;
        const revisionRepo: VfsRevisionPort = {
            selectMaxVersion: async () => 0,
            append: async () => undefined,
            findByPathAndVersion: async () => {
                findFullCalls++;
                throw new Error("prefetch 命中不应取正文");
            },
            findMetaByPathAndVersion: async () => {
                findMetaCalls++;
                return { status: "active", contentHash: "same-hash" };
            },
            findMetasByPathVersions: async () => new Map(),
            listByPath: async () => [],
            maxVersionUnderPrefix: async () => 0,
            deleteByVersions: async () => undefined,
            deleteUnderPrefix: async () => undefined,
        };
        const entryRepo = {
            findContentHash: async () => {
                findHashCalls++;
                return { ok: true, value: "same-hash" };
            },
            findByPath: async () => ({ ok: true, value: { path: "/hash-same.md" } }),
        } as never;
        const vfs: VfsRestorePort = {
            mkdir: async () => undefined,
            read: async () => undefined as never,
            deleteInTransaction: async () => undefined,
            resetHeadToVersionInTransaction: async () => undefined,
        };
        // prefetch 键约定：meta 按 `${path}:${version}`、live hash 按路径（回滚 reconcile
        // 单次 live 扫描 + 批查 meta 的产物）。
        const prefetch: RestorePathPrefetch = {
            revisionMetaByKey: new Map([["/hash-same.md:1", { status: "active", contentHash: "same-hash" }]]),
            liveHashByPath: new Map([["/hash-same.md", "same-hash"]]),
        };
        // prefetch 命中时零逐条查询：取件口假件按类发上面的计数假仓储（被调即计数，
        // 短路仍应零调用）；其余类被取即炸——短路路径不应触碰事务仓储。
        const tx = {
            get: (ctor: unknown) => {
                if (ctor === SqliteVfsRevisionRepository) return revisionRepo;
                if (ctor === SqliteVfsEntryRepository) return entryRepo;
                throw new Error("短路路径不应触碰事务仓储");
            },
        } as never;

        const result = await new RestorePathOps().restoreToRevision(tx, vfs, { logicalPath: "/hash-same.md", version: 1, liveHeadByPath: new Map([["/hash-same.md", 3]]), prefetch });

        assert.equal(result.ok, true);
        if (!result.ok) return;
        assert.equal(result.value, "skipped_same_content_hash");
        assert.equal(findMetaCalls, 0);
        assert.equal(findHashCalls, 0);
        assert.equal(findFullCalls, 0);
    });

    it("RestorePath.restoreToRevision：head version 相等时跳过 meta 与正文", async () => {
        let findCalls = 0;
        let resetCalls = 0;
        const revisionRepo: VfsRevisionPort = {
            selectMaxVersion: async () => 0,
            append: async () => undefined,
            findByPathAndVersion: async () => {
                throw new Error("同 version 短路不应取正文");
            },
            findMetaByPathAndVersion: async () => {
                findCalls++;
                return { status: "active", contentHash: "x" };
            },
            findMetasByPathVersions: async () => new Map(),
            listByPath: async () => [],
            maxVersionUnderPrefix: async () => 0,
            deleteByVersions: async () => undefined,
            deleteUnderPrefix: async () => undefined,
        };
        const vfs: VfsRestorePort = {
            mkdir: async () => undefined,
            read: async () => undefined as never,
            deleteInTransaction: async () => undefined,
            resetHeadToVersionInTransaction: async () => {
                resetCalls++;
            },
        };
        const liveHeadByPath = new Map([["/same.md", 2]]);
        // 短路路径不触碰仓储取件口：同 version 命中应在取件前返回——取件口假件按类发
        // 上面的计数假仓储（被调即计数），其余类被取即炸。
        const tx = {
            get: (ctor: unknown) => {
                if (ctor === SqliteVfsRevisionRepository) return revisionRepo;
                throw new Error("短路路径不应触碰事务仓储");
            },
        } as never;

        const result = await new RestorePathOps().restoreToRevision(tx, vfs, { logicalPath: "/same.md", version: 2, liveHeadByPath });

        assert.equal(result.ok, true);
        if (!result.ok) return;
        assert.equal(result.value, "skipped_same_version");
        assert.equal(findCalls, 0);
        assert.equal(resetCalls, 0);
    });

    it("RestorePath.restoreToRevision：version 不等但 content_hash 相同则跳过解压与 write", async () => {
        let findFullCalls = 0;
        let findMetaCalls = 0;
        let resetCalls = 0;
        const revisionRepo: VfsRevisionPort = {
            selectMaxVersion: async () => 0,
            append: async () => undefined,
            findByPathAndVersion: async () => {
                findFullCalls++;
                throw new Error("hash 短路不应取正文");
            },
            findMetaByPathAndVersion: async () => {
                findMetaCalls++;
                return { status: "active", contentHash: "same-hash" };
            },
            findMetasByPathVersions: async () => new Map(),
            listByPath: async () => [],
            maxVersionUnderPrefix: async () => 0,
            deleteByVersions: async () => undefined,
            deleteUnderPrefix: async () => undefined,
        };
        const vfs: VfsRestorePort = {
            mkdir: async () => undefined,
            read: async () => undefined as never,
            deleteInTransaction: async () => undefined,
            resetHeadToVersionInTransaction: async () => {
                resetCalls++;
            },
        };
        // hash 短路需要 entryRepo 提供 live content_hash 比对。
        const entryRepo = {
            findContentHash: async () => ({ ok: true, value: "same-hash" }),
        } as never;
        // live head 高于锚点（T-RB1），但正文 hash 已与目标 revision 一致
        const liveHeadByPath = new Map([["/hash-same.md", 3]]);
        // hash 短路要点查 meta 与 live hash：取件口假件按类发上面的计数假仓储（非零
        // 调用由计数断言抓住），其余类被取即炸。
        const tx = {
            get: (ctor: unknown) => {
                if (ctor === SqliteVfsRevisionRepository) return revisionRepo;
                if (ctor === SqliteVfsEntryRepository) return entryRepo;
                throw new Error("短路路径不应触碰事务仓储");
            },
        } as never;

        const result = await new RestorePathOps().restoreToRevision(tx, vfs, { logicalPath: "/hash-same.md", version: 1, liveHeadByPath });

        assert.equal(result.ok, true);
        if (!result.ok) return;
        assert.equal(result.value, "skipped_same_content_hash");
        assert.equal(findMetaCalls, 1);
        assert.equal(findFullCalls, 0);
        assert.equal(resetCalls, 0);
    });

    it("RestorePath.restoreToRevision：head version 不等且正文不同时仍执行 restore", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);
        const revisions = new SqliteVfsRevisionRepository(ctx.conn);
        const notePath = `/projects/${project.id}/sessions/${session.id}/workplace/delta.md`;

        await svfs.write(notePath, "anchor");
        const anchorVersion = unwrap(await svfs.read(notePath)).version;
        await svfs.write(notePath, "tail");
        const liveHeadByPath = new Map([[notePath, unwrap(await svfs.read(notePath)).version]]);

        // 事务写法定稿：restore 链在事务回调内跑，仓储在其方法体里经回调取件口 tx.get
        // 现造（外连接实例在回调内排队连接 mutex，死锁）——与生产 reconcileVfsPaths 装配同构。
        const outcome = await Transactional.execute(async (tx) => {
            const txVfs = new RevisionAwareVfsManager(new VfsManager(tx.get(SqliteVfsEntryRepository)));
            const r = await new RestorePathOps().restoreToRevision(tx, txVfs, { logicalPath: notePath, version: anchorVersion, liveHeadByPath });
            return r.ok ? { kind: "completed" as const, value: r.value } : { kind: "failed" as const, error: r.error };
        });

        assert.equal(outcome.kind, "completed");
        if (outcome.kind !== "completed") return;
        assert.equal(outcome.value, "restored");
        assert.equal(unwrap(await svfs.read(notePath)).content, "anchor");
    });

    it("RB-SC1：head 与 checkpoint 同 version 时回滚截断消息且正文不变", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);
        const stablePath = `/projects/${project.id}/sessions/${session.id}/workplace/stable.md`;

        await svfs.write(stablePath, "keep-me");
        const headVersion = unwrap(await svfs.read(stablePath)).version;
        const user1 = unwrap(await ctx.messages.append(session.id, "user", TextBlocks.of("u1")));
        const assistant1 = unwrap(await ctx.messages.append(session.id, "assistant", {
            blocks: [{ type: "text", text: "a1" }],
        }));
        unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, assistant1.id));

        unwrap(await ctx.messages.append(session.id, "user", TextBlocks.of("u2")));
        unwrap(await ctx.messages.append(session.id, "assistant", {
            blocks: [{ type: "text", text: "a2" }],
        }));

        assert.equal(unwrap(await svfs.read(stablePath)).version, headVersion);

        await ctx.sessionFs.rollbackFilesToMessage(session.id, project.id, assistant1.id);

        assert.equal(unwrap(await svfs.read(stablePath)).content, "keep-me");
        assert.equal(unwrap(await svfs.read(stablePath)).version, headVersion);
        const messages = outcomeValue(await ctx.messages.listBySession(session.id));
        assert.equal(messages.length, 2);
        assert.equal(messages[0]!.id, user1.id);
        assert.equal(messages[1]!.id, assistant1.id);
    });
});

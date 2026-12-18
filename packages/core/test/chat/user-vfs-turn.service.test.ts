import {  unwrap, rejectsErr  } from "../helpers/result-unwrap.js";
import {  Result  } from "../../src/api/common/errors/result.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import { type  TdbcConnection } from "@novel-master/core/driver/tdbc";
import {  freshCore, getInternalRow, registerInternalRow  } from "../helpers/fresh-core.js";
import {  SESSION_KKV_DOMAIN_FILE_CACHE, SESSION_KKV_DOMAIN_USER_VFS_PENDING, USER_VFS_PENDING_QUEUE_KEY  } from "../../src/api/model/session-kkv/session-kkv-domains.js";
import {  FileCacheCodec  } from "../../src/internal/domain/component/session-kkv/file-cache-codec.js";
import {  SqliteVfsEntryRepository  } from "../../src/internal/domain/repository/vfs/impl/sqlite-vfs-entry.repository.js";
import {  SqliteVfsRevisionRepository  } from "../../src/internal/domain/repository/vfs/impl/sqlite-vfs-revision.repository.js";
import { TdbcTemplate } from "../../src/internal/infra/tdbc/logic/tdbc-template.js";
import { Hash } from "../../src/api/common/util/hash.js";
import {  UserVfsTurnOps  } from "../../src/internal/domain/manager/chat/build-user-vfs-turn-op.manager.js"
import type { VfsManager } from "../../src/internal/domain/manager/vfs/vfs.manager.js";

// di 测试改道（对象装配方案「测试」节）：UserVfsTurnOps 补成类登记内部行 userVfsTurnOps，静态调用改取行后调实例方法。
freshCore({} as TdbcConnection);
const userVfsTurnOps: UserVfsTurnOps = getInternalRow("userVfsTurnOps");;
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";
/** di 测试改道（对象装配方案「测试」节）：装一代登记表把 conn 绑进 CoreContainer，再取内部行 sessionKkv——与原 createSessionKkvService(conn) 同形（每次调用一代新实例）。 */
function testSessionKkv(conn: TdbcConnection) {
    freshCore(conn);
    return getInternalRow("sessionKkv");
}

novelMasterTestFixture();

/** 断言已停写 user_vfs_pending kkv（user ops 拆除后无操作日志半边）。 */
async function loadPendingQueueJson(conn: TdbcConnection, sessionId: string): Promise<string | null> {
    return unwrap(await testSessionKkv(conn).get(sessionId, SESSION_KKV_DOMAIN_USER_VFS_PENDING, USER_VFS_PENDING_QUEUE_KEY));
}

/** 统一路径模型：单树管理器即全部坐标（取登记表行 vfsManager；装代保证登记表 conn 当代）。 */
function singleTree(conn: TdbcConnection): VfsManager {
    return freshCore(conn).get("vfsManager");
}

/** 仓储构造只收 SQL 模板对象：现造一个绑在 ctx.conn 上的。 */
function templateFor(ctx: ReturnType<typeof getNovelMasterTestContext>): TdbcTemplate {
    return new TdbcTemplate(ctx.conn);
}

/**
 * di 测试改道（对象装配方案「测试」节）：UserVfsTurnManagerDeps 注入面退役后，
 * 管理器的取件行 vfs 即注入缝——freshCore 起一代、register 假 vfs 行（条目先于
 * 行缓存，管理器 executeOp 时现取该行，同代中途换装也生效）后取 userVfsTurn 行。
 * 三个原传 toolRunner / resolveToolCtx 假件的用例改走此口：tool 失败由假 vfs 的
 * write 沿 Result.err 制造（ToolRunner 归一为同一失败 outcome），restore 原语失败
 * 由假 vfs 的 hardDelete / resetHeadToVersion 制造——断言口径一字不动。
 */
function userVfsTurnWithVfs(conn: TdbcConnection, vfs: VfsManager) {
    const core = freshCore(conn);
    // 行 vfsManager 换装成测试假件：管理器 executeOp 时现取该行，同代中途换装也生效。
    registerInternalRow("vfsManager", vfs);
    return core.get("userVfsTurnService");
}

function writeOp(path: string, content: string, toolId = "tu_write") {
    return {
        actionXml: `<action name="write">\n${JSON.stringify({ path, content }, null, 2)}\n</action>`,
        tools: [
            {
                id: toolId,
                name: "write",
                input: { path, content },
            },
        ],
    };
}

describe("UserVfsTurnService", () => {
    it("execute 失败不写盘；成功仅写盘并停写 pending kkv（无操作日志半边）", async () => {
        const ctx = getNovelMasterTestContext();
        const userVfsTurn = freshCore(ctx.conn).get("userVfsTurnService");
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));

        const fail = await userVfsTurn.executeOp(session.id, {
            actionXml: '<action name="write">\n{"path":"/x.md","content":""}\n</action>',
            tools: [
                {
                    id: "tu_bad",
                    name: "write",
                    input: { path: "/x.md" },
                },
            ],
        });
        assert.equal(fail.ok, false);
        assert.equal(await loadPendingQueueJson(ctx.conn, session.id), null);

        const ok = await userVfsTurn.executeOp(session.id, writeOp("/ok.md", "hello", "tu_ok"));
        assert.equal(ok.ok, true);
        assert.equal(await loadPendingQueueJson(ctx.conn, session.id), null);
        assert.equal(unwrap(await ctx.sessionVfs(project.id, session.id).read("/ok.md")).content, "hello");
    });

    it("user_ops write 新建文件补父链目录规则（与 agent 链路一致，C-orch-1）", async () => {
        const ctx = getNovelMasterTestContext();
        const userVfsTurn = freshCore(ctx.conn).get("userVfsTurnService");
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));

        const ok = await userVfsTurn.executeOp(session.id, writeOp("/u/v/w/a.md", "hello", "tu_wr"));
        assert.equal(ok.ok, true);

        // 规则现在是条目上的元信息：新建文件的父链各层都要有目录条目，读出的目录规则为启用
        //（没设过规则的目录读默认值，默认即启用）。
        const entries = new SqliteVfsEntryRepository(templateFor(ctx));
        for (const dir of ["/u", "/u/v", "/u/v/w"]) {
            const entry = unwrap(await entries.findByPath(dir));
            assert.equal(entry?.entryKind, "directory");
            assert.equal(entry?.rule.kind === "directory" && entry.rule.enabled, true);
        }
    });

    it("execute 使用会抛错的 tool 时不写 pending", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));

        // di 测试改道：tool 执行失败由假 vfs 行的 write 沿 Result.err 制造
        //（write 工具把 Err 交 ToolRunner 归一为失败 outcome，与原 test.boom 抛错同一通道）。
        const writeAlwaysFails = new Proxy(singleTree(ctx.conn), {
            get(target, prop, receiver) {
                if (prop === "write") return async () => Result.err(new Error("disk fail"));
                return Reflect.get(target, prop, receiver);
            },
        });
        const userVfsTurn = userVfsTurnWithVfs(ctx.conn, writeAlwaysFails);

        const result = await userVfsTurn.executeOp(session.id, writeOp("/f.md", ""));
        assert.equal(result.ok, false);
        assert.equal(await loadPendingQueueJson(ctx.conn, session.id), null);
    });

    it("T-UO-SWEEP1：第二次 tool 失败时回滚已成功 path（entry 删）；composite 失败只报 partialFailure 且不动既有版本行", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);
        const revisions = new SqliteVfsRevisionRepository(templateFor(ctx));
        const entries = new SqliteVfsEntryRepository(templateFor(ctx));

        // 第二个 tool 失败由假 vfsManager 行制造（/b.md 写入沿 Result.err 失败、
        // /a.md 走真树写成功），断言回滚口径。
        const secondWriteFails = new Proxy(singleTree(ctx.conn), {
            get(target, prop, receiver) {
                if (prop === "write") {
                    return async (path: string, content: string) =>
                        path === "/b.md" ? Result.err(new Error("second fail")) : target.write(path, content);
                }
                return Reflect.get(target, prop, receiver);
            },
        });
        const userVfsTurn = userVfsTurnWithVfs(ctx.conn, secondWriteFails);

        const result = await userVfsTurn.executeOp(session.id, {
            actionXml: '<action name="write">\n{"path":"/a.md","content":""}\n</action>\n<action name="write">\n{"path":"/b.md","content":""}\n</action>',
            tools: [
                {
                    id: "tu_1",
                    name: "write",
                    input: { path: "/a.md", content: "A-orphan-body" },
                },
                {
                    id: "tu_2",
                    name: "write",
                    input: { path: "/b.md", content: "B" },
                },
            ],
        });

        assert.equal(result.ok, false);
        assert.equal(await loadPendingQueueJson(ctx.conn, session.id), null);
        await rejectsErr(() => svfs.read("/a.md"));
        await rejectsErr(() => svfs.read("/b.md"));

        // 补偿后：entry 已删（read NOT_FOUND 由上方 rejectsErr 锁定）。工具写入不再逐次
        // 记版本，这条路径自始至终没有版本行；无引用 blob 留给手动「数据清理」回收。
        const versions = unwrap(await revisions.listAllPathVersions());
        assert.ok(!versions.some((k) => k.path === "/a.md"), "工具写入不留版本行");

        // composite：预埋一条不可达 revision，restore 失败后它必须原样还在
        await svfs.write("/orphan-sweep.md", "seed");
        const orphanEntry = unwrap(await entries.findByPath("/orphan-sweep.md"));
        assert.ok(orphanEntry != null);
        // seed 只产生 entry；再 append 一个 head 不指向的不可达 revision
        //（全局发号下取「当前最大号 + 1」，entry.head_version 不动 ⇒ 不可达）
        const orphanVersion = unwrap(await revisions.selectMaxVersion()) + 1;
        unwrap(await revisions.append({
            version: orphanVersion,
            path: "/orphan-sweep.md",
            status: "active",
            mtimeMs: Date.now(),
            source: "user",
            contentHash: Hash.sha256Hex("pre-sweep-orphan"),
        }));
        const beforeOrphan = unwrap(await revisions.findByPathAndVersion("/orphan-sweep.md", orphanVersion));
        assert.ok(beforeOrphan);

        const failingVfs = new Proxy(singleTree(ctx.conn), {
            get(target, prop, receiver) {
                // /d.md 写入失败触发回滚分支。
                if (prop === "write") {
                    return async (path: string, content: string) =>
                        path === "/d.md" ? Result.err(new Error("second fail")) : target.write(path, content);
                }
                return Reflect.get(target, prop, receiver);
            },
        });
        const compositeTurn = userVfsTurnWithVfs(ctx.conn, failingVfs);
        // 回滚原语失败由假 vfsVersionManager 行制造：清单外路径的回滚走它的 reset。
        // 必须在 userVfsTurnWithVfs（换代清行缓存）之后登记。
        registerInternalRow("vfsVersionManager", new Proxy(getInternalRow("vfsVersionManager"), {
            get(target, prop, receiver) {
                if (prop === "reset") {
                    return async () => Result.err(new Error("restore composite boom"));
                }
                return Reflect.get(target, prop, receiver);
            },
        }));

        const compositeResult = await compositeTurn.executeOp(session.id, {
            actionXml: '<action name="write">\n{"path":"/c.md","content":""}\n</action>\n<action name="write">\n{"path":"/d.md","content":""}\n</action>',
            tools: [
                {
                    id: "tu_c",
                    name: "write",
                    input: { path: "/c.md", content: "C" },
                },
                {
                    id: "tu_d",
                    name: "write",
                    input: { path: "/d.md", content: "D" },
                },
            ],
        });
        assert.equal(compositeResult.ok, false);
        assert.ok(compositeResult.partialFailure);
        // restore 原语失败（composite）不产生半清理状态：entry 与版本行都不被动
        const afterOrphan = unwrap(await revisions.findByPathAndVersion("/orphan-sweep.md", orphanVersion));
        assert.ok(afterOrphan, "composite 失败不得误删既有版本行");
    });

    it("T2：两次 tool 均成功时磁盘保留、停写 pending kkv", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);

        const userVfsTurn = freshCore(ctx.conn).get("userVfsTurnService");

        const ok = await userVfsTurn.executeOp(session.id, {
            actionXml: '<action name="write">\n{"path":"/1.md","content":""}\n</action>\n<action name="write">\n{"path":"/2.md","content":""}\n</action>',
            tools: [
                {
                    id: "tu_1",
                    name: "write",
                    input: { path: "/1.md", content: "one" },
                },
                {
                    id: "tu_2",
                    name: "write",
                    input: { path: "/2.md", content: "two" },
                },
            ],
        });
        assert.equal(ok.ok, true);

        assert.equal(await loadPendingQueueJson(ctx.conn, session.id), null);
        assert.equal(unwrap(await svfs.read("/1.md")).content, "one");
        assert.equal(unwrap(await svfs.read("/2.md")).content, "two");
    });

    it("executeOp 可递归删除目录（不触发 IS_DIRECTORY）", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);
        const userVfsTurn = freshCore(ctx.conn).get("userVfsTurnService");

        unwrap(await svfs.mkdir("/55"));
        await svfs.write("/55/诗歌.txt", "poem");

        const result = await userVfsTurn.executeOp(session.id, userVfsTurnOps.buildDelete("/55", true));
        assert.equal(result.ok, true);
        await rejectsErr(() => svfs.ls("/55"));
    });

    it("T-FC1 assembly: ChatServiceFactory.createUserVfsTurnBundle write 后有 file_cache full:{path}", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const userVfsTurn = freshCore(ctx.conn).get("userVfsTurnService");
        const sk = testSessionKkv(ctx.conn);

        const result = await userVfsTurn.executeOp(session.id, writeOp("/asm-fc.md", "from-bundle"));
        assert.equal(result.ok, true);

        const raw = unwrap(await sk.get(session.id, SESSION_KKV_DOMAIN_FILE_CACHE, FileCacheCodec.fileCacheKey("full", "/asm-fc.md")));
        assert.ok(raw != null, "sessionKkv 须经 resolveToolCtx 注入");
        const payload = FileCacheCodec.parseFileCachePayload(raw!);
        assert.ok(payload.ok);
        assert.equal(payload.value.body, "from-bundle");
    });
});

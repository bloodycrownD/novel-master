import { VfsManager } from "../../src/internal/domain/manager/vfs/vfs.manager.js";
import type { TdbcConnection } from "../../src/internal/infra/tdbc/ports/connection.port.js";
import {  unwrap, rejectsErr  } from "../helpers/result-unwrap.js";
import {  Result  } from "../../src/api/common/errors/either.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import { type  TdbcConnection } from "@novel-master/core/driver/tdbc";
import {  freshCore, getInternalRow, registerInternalRow  } from "../helpers/fresh-core.js";
import {  SESSION_KKV_DOMAIN_FILE_CACHE, SESSION_KKV_DOMAIN_USER_VFS_PENDING, USER_VFS_PENDING_QUEUE_KEY  } from "../../src/api/model/session-kkv/session-kkv-domains.js";
import {  RuleSnapshotCodec  } from "../../src/internal/domain/component/rule-snapshot-codec/rule-snapshot-codec.js";
import {  SqliteVfsEntryRepository  } from "../../src/internal/domain/repo/vfs/impl/sqlite-vfs-entry.repository.js";
import {  SqliteVfsRevisionRepository  } from "../../src/internal/domain/repo/vfs/impl/sqlite-vfs-revision.repository.js";
import {  DefaultVfsService  } from "../../src/api/service/vfs/impl/vfs.service.js";
import {  RevisionAwareVfsService  } from "../../src/internal/domain/manager/vfs/revision-aware.manager.js";
import { Hash } from "../../src/api/common/hash.js";
import {  UserVfsTurnOps  } from "../../src/internal/domain/manager/chat/build-user-vfs-turn-op.manager.js"
import type { VfsService } from "../../src/internal/domain/model/vfs/vfs-service.js";
import type { TdbcConnection } from "@novel-master/core/driver/tdbc";

// di 测试改道（对象装配方案「测试」节）：UserVfsTurnOps 补成类登记内部行 userVfsTurnOps，静态调用改取行后调实例方法。
freshCore({} as TdbcConnection);
const userVfsTurnOps: UserVfsTurnOps = getInternalRow("userVfsTurnOps");;
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";
/** di 测试改道（对象装配方案「测试」节）：装一代登记表把 conn 绑进 CoreInternal，再取内部行 sessionKkv——与原 createSessionKkvService(conn) 同形（每次调用一代新实例）。 */
function testSessionKkv(conn: TdbcConnection) {
    freshCore(conn);
    return getInternalRow("sessionKkv");
}

novelMasterTestFixture();

/** 断言已停写 user_vfs_pending kkv（user ops 拆除后无操作日志半边）。 */
async function loadPendingQueueJson(conn: TdbcConnection, sessionId: string): Promise<string | null> {
    return testSessionKkv(conn).get(sessionId, SESSION_KKV_DOMAIN_USER_VFS_PENDING, USER_VFS_PENDING_QUEUE_KEY);
}

/** 统一路径模型：单树服务即全部坐标（helpers/novel-master.ts 同款装配）。 */
function singleTree(conn: TdbcConnection) {
    return new RevisionAwareVfsService(new DefaultVfsService(new VfsManager(new SqliteVfsEntryRepository(conn))));
}

/**
 * di 测试改道（对象装配方案「测试」节）：UserVfsTurnManagerDeps 注入面退役后，
 * 管理器的取件行 vfs 即注入缝——freshCore 起一代、register 假 vfs 行（条目先于
 * 行缓存，管理器 executeOp 时现取该行，同代中途换装也生效）后取 userVfsTurn 行。
 * 三个原传 toolRunner / resolveToolCtx 假件的用例改走此口：tool 失败由假 vfs 的
 * write 沿 Result.err 制造（ToolRunner 归一为同一失败 outcome），restore 原语失败
 * 由假 vfs 的 hardDelete / resetHeadToVersion 制造——断言口径一字不动。
 */
function userVfsTurnWithVfs(conn: TdbcConnection, vfs: VfsService) {
    const core = freshCore(conn);
    registerInternalRow("vfs", () => vfs);
    return core.get("userVfsTurn");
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
        const userVfsTurn = freshCore(ctx.conn).get("userVfsTurn");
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
        const userVfsTurn = freshCore(ctx.conn).get("userVfsTurn");
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));

        const ok = await userVfsTurn.executeOp(session.id, writeOp("/u/v/w/a.md", "hello", "tu_wr"));
        assert.equal(ok.ok, true);

        // resolveToolCtx 注入了单树 workplace：
        // 新建文件的父链各层应补上默认 rule_on，与 agent 链路同款
        const workplace = freshCore(ctx.conn).get("workplaceAt")("/");
        assert.equal(unwrap(await workplace.getDirRule("/u"))?.ruleEnabled, true);
        assert.equal(unwrap(await workplace.getDirRule("/u/v"))?.ruleEnabled, true);
        assert.equal(unwrap(await workplace.getDirRule("/u/v/w"))?.ruleEnabled, true);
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

    it("T-UO-SWEEP1：第二次 tool 失败时回滚已成功 path（entry 删、无引用版本当场清）；composite 失败只报 partialFailure", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);
        const revisions = new SqliteVfsRevisionRepository(ctx.conn);
        const entries = new SqliteVfsEntryRepository(ctx.conn);

        // di 测试改道：第二个 tool 失败由假 vfs 行制造（/b.md 写入沿 Result.err 失败、
        // /a.md 走真树写成功），回滚与当场清版本的断言口径不变。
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

        // 补偿后：entry 已删（read NOT_FOUND 由上方 rejectsErr 锁定）；该路径无引用
        // 版本行随 hardDelete 在同一事务当场清掉（变更点 15 字面口径，2026-12-05
        // 用户拍板——快照外路径的孤儿写入不留史，revision-aware-unified 同款落点）
        const versions = await revisions.listAllPathVersions();
        assert.ok(
            !versions.some((k) => k.path === "/a.md"),
            "快照外路径的孤儿版本随 hardDelete 当场清掉，不再留史",
        );
        // 版本行清掉则 blob 触发器计数归零、且无 entry 引用——blob 行同事务回收
        //（content_hash 列始终存 Hash.sha256Hex() 输出的 hex 格式）
        const orphanHash = Hash.sha256Hex("A-orphan-body");
        const hashRows = await ctx.conn.query<{ content_hash: string }>(`SELECT content_hash FROM vfs_content_blob`, []);
        assert.ok(
            !hashRows.some((r) => String(r.content_hash) === orphanHash),
            "无引用版本已清，blob 触发器应回收该内容",
        );

        // composite restore 后仍执行 sweep：预埋不可达 revision，restore 抛错后须消失
        await svfs.write("/orphan-sweep.md", "seed", { versionCheck: false });
        const orphanEntry = unwrap(await entries.findByPath("/orphan-sweep.md"));
        assert.ok(orphanEntry != null);
        // 用 seed 产生 entry + revision 后，再 append 一个 head 不指向的不可达 revision
        //（全局发号下取「当前最大号 + 1」，entry.head_version 不动 ⇒ 不可达）
        const orphanVersion = (await revisions.selectMaxVersion()) + 1;
        await revisions.append({
            version: orphanVersion,
            path: "/orphan-sweep.md",
            status: "active",
            mtimeMs: Date.now(),
            source: "user",
            content: "pre-sweep-orphan",
        });
        const beforeOrphan = unwrap(await revisions.findByPathAndVersion("/orphan-sweep.md", orphanVersion));
        assert.ok(beforeOrphan);

        const baseVfs = singleTree(ctx.conn);
        const failingVfs = new Proxy(baseVfs, {
            get(target, prop, receiver) {
                // /d.md 写入失败触发回滚分支（原 toolRunner 第二 call 失败 outcome 同款），
                // restore 原语失败走 Result.err（错误通道迁移四期：不再 throw）。
                if (prop === "write") {
                    return async (path: string, content: string) =>
                        path === "/d.md" ? Result.err(new Error("second fail")) : target.write(path, content);
                }
                if (prop === "hardDelete" || prop === "resetHeadToVersion") {
                    return async () => Result.err(new Error("restore composite boom"));
                }
                return Reflect.get(target, prop, receiver);
            },
        });

        // di 测试改道：composite 段把 vfs 行换装成 restore 原语失败的假件（原
        // resolveToolCtx 覆盖同款假件），管理器 executeOp 时现取行，换装即生效。
        const compositeTurn = userVfsTurnWithVfs(ctx.conn, failingVfs);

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

        const userVfsTurn = freshCore(ctx.conn).get("userVfsTurn");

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
        const userVfsTurn = freshCore(ctx.conn).get("userVfsTurn");

        unwrap(await svfs.mkdir("/55"));
        await svfs.write("/55/诗歌.txt", "poem", { versionCheck: false });

        const result = await userVfsTurn.executeOp(session.id, userVfsTurnOps.buildDelete("/55", true));
        assert.equal(result.ok, true);
        await rejectsErr(() => svfs.list("/55"));
    });

    it("T-FC1 assembly: ChatServiceFactory.createUserVfsTurnBundle write 后有 file_cache full:{path}", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const userVfsTurn = freshCore(ctx.conn).get("userVfsTurn");
        const sk = testSessionKkv(ctx.conn);

        const result = await userVfsTurn.executeOp(session.id, writeOp("/asm-fc.md", "from-bundle"));
        assert.equal(result.ok, true);

        const raw = unwrap(await sk.get(session.id, SESSION_KKV_DOMAIN_FILE_CACHE, RuleSnapshotCodec.fileCacheKey("full", "/asm-fc.md")));
        assert.ok(raw != null, "sessionKkv 须经 resolveToolCtx 注入");
        const payload = RuleSnapshotCodec.parseFileCachePayload(raw!);
        assert.ok(payload.ok);
        assert.equal(payload.value.body, "from-bundle");
    });
});

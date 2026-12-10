import {  unwrap, rejectsErr  } from "../helpers/result-unwrap.js";
import {  Result  } from "../../src/api/common/errors/either.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  z  } from "zod";
import { type  TdbcConnection } from "@novel-master/core/driver/tdbc";
import {  type BuiltinToolContext  } from "../../src/internal/domain/manager/tool/builtin-tool-context.manager.js";
import {  ChatServiceFactory  } from "@novel-master/core/factory";
import {  SessionKkvServiceFactory  } from "../../src/api/factory/session-kkv/create-session-kkv-service.js";
import {  WorkplaceServiceFactory  } from "../../src/api/factory/workplace/create-workplace-service.js";
import {  SESSION_KKV_DOMAIN_FILE_CACHE, SESSION_KKV_DOMAIN_USER_VFS_PENDING, USER_VFS_PENDING_QUEUE_KEY  } from "@/api/model/session-kkv/session-kkv-domains.js";
import {  RuleSnapshotCodec  } from "../../src/internal/domain/component/rule-snapshot-codec/rule-snapshot-codec.js";
import {  SqliteSessionRepository  } from "../../src/internal/domain/repo/chat/impl/sqlite-session.repository.js";
import {  ToolRegistry  } from "../../src/internal/domain/component/tool/tool-registry.js";
import {  ToolRunner  } from "../../src/internal/domain/manager/tool/tool-runner.manager.js";
import {  BuiltinTools  } from "../../src/internal/domain/manager/tool/register-builtin-tools.manager.js";
import {  DefaultUserVfsTurnService  } from "../../src/api/service/chat/impl/user-vfs-turn.service.js";
import {  DefaultMessageService  } from "../../src/api/service/chat/impl/message.service.js";
import {  SqliteMessageRepository  } from "../../src/internal/domain/repo/chat/impl/sqlite-message.repository.js";
import {  SqliteVfsEntryRepository  } from "../../src/internal/domain/repo/vfs/impl/sqlite-vfs-entry.repository.js";
import {  SqliteMessageCheckpointRepository as CheckpointRepo  } from "../../src/internal/domain/repo/message-checkpoint/impl/sqlite-message-checkpoint.repository.js";
import {  SqliteVfsRevisionRepository  } from "../../src/internal/domain/repo/vfs/impl/sqlite-vfs-revision.repository.js";
import {  DefaultVfsService  } from "../../src/api/service/vfs/impl/vfs.service.js";
import {  RevisionAwareVfsService  } from "../../src/internal/domain/manager/vfs/revision-aware.manager.js";
import { Hash } from "@/api/common/hash.js";
import {  UserVfsTurnOps  } from "../../src/internal/domain/manager/chat/build-user-vfs-turn-op.manager.js";
import {  MessageCheckpointFactory  } from "../../src/api/factory/message-checkpoint/message-checkpoint-factory.js";
import type { UserVfsTurnManagerDeps } from "../../src/internal/domain/manager/chat/user-vfs-turn.manager.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";

novelMasterTestFixture();

/** 断言已停写 user_vfs_pending kkv（user ops 拆除后无操作日志半边）。 */
async function loadPendingQueueJson(conn: TdbcConnection, sessionId: string): Promise<string | null> {
    return SessionKkvServiceFactory.create({ conn }).get(sessionId, SESSION_KKV_DOMAIN_USER_VFS_PENDING, USER_VFS_PENDING_QUEUE_KEY);
}

/** 统一路径模型：单树服务即全部坐标（helpers/novel-master.ts 同款装配）。 */
function singleTree(conn: TdbcConnection) {
    return new RevisionAwareVfsService(conn, new DefaultVfsService(new SqliteVfsEntryRepository(conn)));
}

function makeToolCtx(conn: TdbcConnection, projectId: string, sessionId: string): BuiltinToolContext {
    const messageRepo = new SqliteMessageRepository(conn);
    return {
        vfs: singleTree(conn),
        projectId,
        sessionId,
        sessionKkv: SessionKkvServiceFactory.create({ conn }),
    };
}

function makeUserVfsTurnDeps(conn: TdbcConnection, overrides: Partial<UserVfsTurnManagerDeps> = {}): UserVfsTurnManagerDeps {
    const sessionRepo = new SqliteSessionRepository(conn);
    const messageRepo = new SqliteMessageRepository(conn);
    const vfsRepo = new SqliteVfsEntryRepository(conn);
    const checkpointRepo = new CheckpointRepo(conn);
    const revisionRepo = new SqliteVfsRevisionRepository(conn);
    const messages = new DefaultMessageService({
        conn,
        sessions: sessionRepo,
        messages: messageRepo,
        vfs: vfsRepo,
        checkpoints: checkpointRepo,
        revisions: revisionRepo,
    });

    const registry = new ToolRegistry<BuiltinToolContext>();
    BuiltinTools.register(registry);
    const toolRunner = new ToolRunner(registry);

    return {
        conn,
        sessions: sessionRepo,
        sessionKkv: SessionKkvServiceFactory.create({ conn }),
        messages,
        chatMessages: messageRepo,
        checkpoints: checkpointRepo,
        entries: vfsRepo,
        revisions: revisionRepo,
        toolRunner,
        resolveToolCtx: (sid, pid) => makeToolCtx(conn, pid, sid),
        workplaceAt: (rootPath: string) => WorkplaceServiceFactory.create({ conn, rootPath }),
        messageCheckpoint: MessageCheckpointFactory.create({ conn }),
        ...overrides,
    };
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
        const { userVfsTurn } = ChatServiceFactory.createUserVfsTurnBundle({ conn: ctx.conn });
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
        const { userVfsTurn } = ChatServiceFactory.createUserVfsTurnBundle({ conn: ctx.conn });
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));

        const ok = await userVfsTurn.executeOp(session.id, writeOp("/u/v/w/a.md", "hello", "tu_wr"));
        assert.equal(ok.ok, true);

        // resolveToolCtx 注入了单树 workplace：
        // 新建文件的父链各层应补上默认 rule_on，与 agent 链路同款
        const workplace = WorkplaceServiceFactory.create({conn: ctx.conn, rootPath: "/"});
        assert.equal(unwrap(await workplace.getDirRule("/u"))?.ruleEnabled, true);
        assert.equal(unwrap(await workplace.getDirRule("/u/v"))?.ruleEnabled, true);
        assert.equal(unwrap(await workplace.getDirRule("/u/v/w"))?.ruleEnabled, true);
    });

    it("execute 使用会抛错的 tool 时不写 pending", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));

        const registry = new ToolRegistry<BuiltinToolContext>();
        registry.register({
            name: "test.boom",
            description: () => "boom",
            inputSchema: z.object({}),
            async run() {
                throw new Error("disk fail");
            },
        });
        const toolRunner = new ToolRunner(registry);

        const userVfsTurn = new DefaultUserVfsTurnService(makeUserVfsTurnDeps(ctx.conn, { toolRunner }));

        const result = await userVfsTurn.executeOp(session.id, {
            actionXml: '<action name="write">\n{"path":"/f.md","content":""}\n</action>',
            tools: [{ id: "tu_boom", name: "test.boom", input: {} }],
        });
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

        const registry = new ToolRegistry<BuiltinToolContext>();
        BuiltinTools.register(registry);
        const innerRunner = new ToolRunner(registry);
        const toolRunner = {
            runParallel: async (calls, toolCtx) => {
                const outcomes = [];
                for (let index = 0; index < calls.length; index += 1) {
                    const call = calls[index];
                    if (index === 1) {
                        outcomes.push({ ok: false as const, error: new Error("second fail") });
                        continue;
                    }
                    try {
                        const output = await innerRunner.call(call.name, call.input, toolCtx);
                        outcomes.push({ ok: true as const, output });
                    } catch (error: unknown) {
                        outcomes.push({ ok: false as const, error });
                    }
                }
                return outcomes;
            },
            call: innerRunner.call.bind(innerRunner),
        } as ToolRunner<BuiltinToolContext>;

        const userVfsTurn = new DefaultUserVfsTurnService(makeUserVfsTurnDeps(ctx.conn, { toolRunner }));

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
                if (prop === "hardDelete" || prop === "resetHeadToVersion") {
                    // 错误通道迁移四期：restore 原语失败走 Result.err（不再 throw）
                    return async () => Result.err(new Error("restore composite boom"));
                }
                return Reflect.get(target, prop, receiver);
            },
        });

        const compositeTurn = new DefaultUserVfsTurnService(
            makeUserVfsTurnDeps(ctx.conn, {
                toolRunner,
                resolveToolCtx: () => ({
                    vfs: failingVfs,
                    projectId: project.id,
                    sessionId: session.id,
                    sessionKkv: SessionKkvServiceFactory.create({ conn: ctx.conn }),
                }),
            })
        );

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

        const userVfsTurn = new DefaultUserVfsTurnService(makeUserVfsTurnDeps(ctx.conn));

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
        const { userVfsTurn } = ChatServiceFactory.createUserVfsTurnBundle({ conn: ctx.conn });

        unwrap(await svfs.mkdir("/55"));
        await svfs.write("/55/诗歌.txt", "poem", { versionCheck: false });

        const result = await userVfsTurn.executeOp(session.id, UserVfsTurnOps.buildDelete("/55", true));
        assert.equal(result.ok, true);
        await rejectsErr(() => svfs.list("/55"));
    });

    it("T-FC1 assembly: ChatServiceFactory.createUserVfsTurnBundle write 后有 file_cache full:{path}", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const { userVfsTurn } = ChatServiceFactory.createUserVfsTurnBundle({ conn: ctx.conn });
        const sk = SessionKkvServiceFactory.create({ conn: ctx.conn });

        const result = await userVfsTurn.executeOp(session.id, writeOp("/asm-fc.md", "from-bundle"));
        assert.equal(result.ok, true);

        const raw = unwrap(await sk.get(session.id, SESSION_KKV_DOMAIN_FILE_CACHE, RuleSnapshotCodec.fileCacheKey("full", "/asm-fc.md")));
        assert.ok(raw != null, "sessionKkv 须经 resolveToolCtx 注入");
        const payload = RuleSnapshotCodec.parseFileCachePayload(raw!);
        assert.ok(payload.ok);
        assert.equal(payload.value.body, "from-bundle");
    });
});

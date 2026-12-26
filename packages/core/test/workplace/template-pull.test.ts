import type { TdbcConnection } from "../../src/api/driver/tdbc.js";
import {  outcomeValue  } from "../helpers/outcome-value.js";
import {  unwrap  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import { TextBlocks, NovelMasterChatMessage } from '@novel-master/core/model/message';

import {  freshCore, getInternalRow  } from "../helpers/fresh-core.js";
import {  boundWorkplace  } from "../helpers/bound-workplace.js";
import {  SqliteMessageCheckpointRepository  } from "../../src/internal/domain/repository/message/impl/sqlite-message-checkpoint.repository.js";
import { TdbcTemplate } from "../../src/internal/infra/tdbc/logic/tdbc-template.js";
import { WorkplaceEval } from "../../src/api/common/workplace/workplace-eval.js";
import { DEFAULT_WORKPLACE_DIR_RULE } from "../../src/api/model/workplace/default-dir-rule.js";
import type { FillPolicy, InclusionMode, SortField, SortOrder, WorkplaceRuleRow } from "../../src/api/model/workplace/workplace.js";
import type { VfsEntryRule } from "../../src/api/model/vfs/vfs-entry-meta.js";
import {  WorkplaceDisplayAssembler  } from "../../src/internal/domain/manager/workplace/assemble-workplace-display.manager.js";
// CR-F03：本文件原先用「让出 5 次 setImmediate」等 assemble 的 fire-and-forget
// file_cache 回填。回填写入经 load-or-fill-file-cache 的 scheduleBackfill 推迟到
// `setTimeout(0)` **宏任务**，而 setImmediate 跑在 check 队列——同一轮里连让 5 次
// check 也不跨过那个 0ms timer，于是「前置条件：file_cache 域应有行」间歇性红
// （6 文件并行冷跑首轮即复现）。settlePendingFileCacheBackfills 直接等在途集合
// 落定，是确定性闸门，不依赖调度顺序。
//
// ⚠️ 该 pending 集合是**按进程共享**的：settle 会连带等掉本进程其它用例的在途
// 回填。这在本文件无害（多等而已），但别把它当「只等本次组装」。
import {  FileCache  } from "../../src/internal/domain/manager/workplace/load-or-fill-file-cache.manager.js";
import { FileCacheCodec } from "../../src/internal/domain/component/session-kkv/file-cache-codec.js";
import {  SESSION_KKV_DOMAIN_FILE_CACHE, SESSION_KKV_DOMAIN_USAGE_STATS, USAGE_STATS_TOOL_USE_COUNT_KEY  } from "../../src/api/model/session-kkv/session-kkv-domains.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";
/** di 测试改道（对象装配方案「测试」节）：装一代登记表把 conn 绑进 CoreContainer，再取内部行 sessionKkv——与原 createSessionKkvService(conn) 同形（每次调用一代新实例）。 */
function testSessionKkv(conn: TdbcConnection) {
    freshCore(conn);
    return getInternalRow("sessionKkv");
}


novelMasterTestFixture();

/** 改目录规则：整份覆盖写到目录条目上（目录条目必须已存在）；没给的字段取默认目录规则，没给 ruleEnabled 视为启用。 */
async function setDirRule(p: { dirPath: string; ruleEnabled?: boolean; sortField?: SortField; sortOrder?: SortOrder; headCount?: number; tailCount?: number; fillPolicy?: FillPolicy }): Promise<void> {
    const rule: VfsEntryRule = { kind: "directory", enabled: p.ruleEnabled ?? true, sortField: p.sortField ?? DEFAULT_WORKPLACE_DIR_RULE.sortField, sortOrder: p.sortOrder ?? DEFAULT_WORKPLACE_DIR_RULE.sortOrder, headCount: p.headCount ?? DEFAULT_WORKPLACE_DIR_RULE.headCount, tailCount: p.tailCount ?? DEFAULT_WORKPLACE_DIR_RULE.tailCount, fillPolicy: p.fillPolicy ?? DEFAULT_WORKPLACE_DIR_RULE.fillPolicy };
    unwrap(await getInternalRow("vfsMetaService").update(p.dirPath, rule));
}

/** 改文件规则：整份覆盖写到文件条目上（文件条目必须已存在）。 */
async function setFileRule(p: { path: string; inclusionMode: InclusionMode }): Promise<void> {
    unwrap(await getInternalRow("vfsMetaService").update(p.path, { kind: "file", inclusionMode: p.inclusionMode }));
}

/** 平铺列表行：评估结果的 DFS 行。 */
async function listRows(rootPath: string): Promise<WorkplaceRuleRow[]> {
    return WorkplaceEval.buildListRows(unwrap(await getInternalRow("workplaceManager").evaluateRuleView(rootPath)));
}

/** 模板拉取服务行（templateService）。 */
async function pullSessionTemplate(sessionId: string): Promise<void> {
    unwrap(await getInternalRow("templateService").pullSessionTemplate(sessionId));
}

function projectWorkplaceRoot(projectId: string): string {
    return `/projects/${projectId}/workplace`;
}
function sessionWorkplaceRoot(projectId: string, sessionId: string): string {
    return `/projects/${projectId}/sessions/${sessionId}/workplace`;
}

/** 组装一次常驻工作区前缀（返回 <workplace> 包裹的展示串）。 */
async function assembleWorkplace(
    projectId: string,
    sessionId: string
): Promise<string> {
    const ctx = getNovelMasterTestContext();
    const root = sessionWorkplaceRoot(projectId, sessionId);
    return outcomeValue(
        await WorkplaceDisplayAssembler.assemble(
            sessionId,
            {
                workplace: boundWorkplace(getInternalRow("workplaceManager"), root), workplaceRootPath: root,
                vfs: ctx.sessionVfs(projectId, sessionId),
                layout: { workplace: "<workplace>" },
            }
        )
    ).workplaceDisplay;
}

/** 让 session 工作区的目标文件以 full 档进入评估视图。 */
async function pinFullRule(
    projectId: string,
    sessionId: string,
    path: string
): Promise<void> {
    const root = sessionWorkplaceRoot(projectId, sessionId);
    await setDirRule({ dirPath: root, headCount: 2 });
    await setFileRule({ path, inclusionMode: "show" });
}

describe("template pull", () => {
    it("session create copies worktree with path mapping", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const proot = projectWorkplaceRoot(project.id);
        await ctx.projectVfs(project.id).write(`${proot}/a.md`, "A");
        await setDirRule({
            dirPath: proot,
            headCount: 2,
        });
        await setFileRule({
            path: `${proot}/a.md`,
            inclusionMode: "show",
        });

        const session = unwrap(await ctx.sessions.create(project.id));
        const sroot = sessionWorkplaceRoot(project.id, session.id);
        const rows = await listRows(sroot);
        const fileRow = rows.find((r) => r.path === `${sroot}/a.md`);
        if (fileRow?.kind !== "file") {
            assert.fail("应找到 sroot/a.md 的文件行");
        }
        assert.equal(fileRow.inclusionMode, "show");
        const dirRoot = rows.find((r) => r.path === sroot);
        if (dirRoot?.kind !== "dir") {
            assert.fail("应找到 sroot 的目录行");
        }
        assert.equal(dirRoot.ruleState, "rule_on");
    });

    it("session pull clears message checkpoints but keeps messages", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const proot = projectWorkplaceRoot(project.id);
        await ctx.projectVfs(project.id).write(`${proot}/x.md`, "X");
        const session = unwrap(await ctx.sessions.create(project.id));
        const sroot = sessionWorkplaceRoot(project.id, session.id);
        const svfs = ctx.sessionVfs(project.id, session.id);
        await svfs.write(`${sroot}/only.md`, "local");
        unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("hi")).build()));
        const assistant = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("assistant").content(TextBlocks.fromText("wrote")).build()));
        await svfs.write(`${sroot}/x.md`, "snap");
        unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, assistant.id));
        const checkpointRepo = new SqliteMessageCheckpointRepository(new TdbcTemplate(ctx.conn));
        assert.equal(
            (unwrap(await checkpointRepo.queryByParams({ sessionId: session.id, messageIds: [assistant.id] }))).length > 0,
            true,
        );

        await ctx.projectVfs(project.id).write(`${proot}/x.md`, "NEW");
        await pullSessionTemplate(session.id);

        const paths = unwrap(await svfs.tree(sroot))
            .filter((e) => e.kind === "file")
            .map((e) => e.path);
        assert.deepEqual(paths, [`${sroot}/x.md`]);
        assert.equal(unwrap(await svfs.read(`${sroot}/x.md`)).content, "NEW");
        assert.equal((unwrap(await ctx.messages.queryByParams({ sessionId: session.id }))).length, 2);
        assert.equal(
            (unwrap(await checkpointRepo.queryByParams({ sessionId: session.id, messageIds: [assistant.id] }))).length,
            0,
            "拉取后检查点锚点应被清掉（紧凑记录形态下锚点即检查点全部状态）",
        );
    });

    it("session create 仅复制 template 文件", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const proot = projectWorkplaceRoot(project.id);
        await ctx.projectVfs(project.id).write(`${proot}/a.md`, "A");
        await ctx.projectVfs(project.id).write(`${proot}/b.md`, "B");

        const session = unwrap(await ctx.sessions.create(project.id));
        const sroot = sessionWorkplaceRoot(project.id, session.id);
        const svfs = ctx.sessionVfs(project.id, session.id);
        const paths = unwrap(await svfs.tree(sroot))
            .filter((e) => e.kind === "file")
            .map((e) => e.path)
            .sort();
        assert.deepEqual(paths, [`${sroot}/a.md`, `${sroot}/b.md`]);
    });

    it("session pull replace 语义移除 session 独有孤儿文件", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const proot = projectWorkplaceRoot(project.id);
        await ctx.projectVfs(project.id).write(`${proot}/a.md`, "A");
        const session = unwrap(await ctx.sessions.create(project.id));
        const sroot = sessionWorkplaceRoot(project.id, session.id);
        const svfs = ctx.sessionVfs(project.id, session.id);
        await svfs.write(`${sroot}/orphan.md`, "orphan");

        await pullSessionTemplate(session.id);

        const paths = unwrap(await svfs.tree(sroot))
            .filter((e) => e.kind === "file")
            .map((e) => e.path)
            .sort();
        assert.deepEqual(paths, [`${sroot}/a.md`]);
    });

    // ---- RT-08：模板拉取是会话 workplace 的整树覆盖，必须对齐 prompt 缓存 ----

    it("T-P1: 模板拉取后 file_cache 域被清空", async () => {
        const ctx = getNovelMasterTestContext();
        const suffix = testIsolationSuffix();
        const project = unwrap(await ctx.projects.create(`P-${suffix}`));
        const proot = projectWorkplaceRoot(project.id);
        await ctx.projectVfs(project.id).write(`${proot}/a.md`, `A-${suffix}`);
        const session = unwrap(await ctx.sessions.create(project.id));
        const sroot = sessionWorkplaceRoot(project.id, session.id);
        await pinFullRule(project.id, session.id, `${sroot}/a.md`);

        // 先组装一次，让 file_cache 域有真实行
        const before = await assembleWorkplace(project.id, session.id);
        assert.ok(before.includes("A-"), "前置条件：组装应命中 /a.md 的正文");
        await FileCache.settlePendingBackfills();
        const kkv = testSessionKkv(ctx.conn);
        const cacheKey = FileCacheCodec.fileCacheKey("full", `${sroot}/a.md`);
        assert.notEqual(unwrap(await kkv.get(session.id, SESSION_KKV_DOMAIN_FILE_CACHE, cacheKey)), null, "前置条件：file_cache 域应有行");

        await pullSessionTemplate(session.id);

        assert.equal(unwrap(await kkv.get(session.id, SESSION_KKV_DOMAIN_FILE_CACHE, cacheKey)), null, "拉取后 file_cache 域应被清空");
    });
    it("T-P2: 模板拉取后 usage_stats.toolUseCount 被写哨兵空串", async () => {
        const ctx = getNovelMasterTestContext();
        const suffix = testIsolationSuffix();
        const project = unwrap(await ctx.projects.create(`P-${suffix}`));
        const proot = projectWorkplaceRoot(project.id);
        await ctx.projectVfs(project.id).write(`${proot}/a.md`, `A-${suffix}`);
        const session = unwrap(await ctx.sessions.create(project.id));
        const kkv = testSessionKkv(ctx.conn);
        unwrap(await kkv.set(
            session.id,
            SESSION_KKV_DOMAIN_USAGE_STATS,
            USAGE_STATS_TOOL_USE_COUNT_KEY,
            "42"
        ));

        await pullSessionTemplate(session.id);

        assert.equal(
            unwrap(await kkv.get(
                session.id,
                SESSION_KKV_DOMAIN_USAGE_STATS,
                USAGE_STATS_TOOL_USE_COUNT_KEY,
            )),
            "",
            "拉取后 toolUseCount 应被写哨兵空串（失效协议是哨兵而非 delete）",
        );
    });

    it("T-P3: 同路径内容变更后拉取，workplace 前缀不再命中陈旧 file_cache", async () => {
        const ctx = getNovelMasterTestContext();
        const suffix = testIsolationSuffix();
        const project = unwrap(await ctx.projects.create(`P-${suffix}`));
        const proot = projectWorkplaceRoot(project.id);
        await ctx.projectVfs(project.id).write(`${proot}/a.md`, `v1-${suffix}`);
        const session = unwrap(await ctx.sessions.create(project.id));
        const sroot = sessionWorkplaceRoot(project.id, session.id);
        await pinFullRule(project.id, session.id, `${sroot}/a.md`);

        // 第一次组装：file_cache 缓存住 v1
        const first = await assembleWorkplace(project.id, session.id);
        assert.ok(
            first.includes(`v1-${suffix}`),
            "前置条件：首次组装应注入 v1 正文",
        );
        // 关键前置条件：file_cache 必须真的落了行，否则第二次组装是走 miss 回填、
        // 本用例就成了一条测不到「陈旧缓存续命」的废断言。
        await FileCache.settlePendingBackfills();
        assert.notEqual(
            unwrap(await testSessionKkv(ctx.conn).get(session.id, SESSION_KKV_DOMAIN_FILE_CACHE, FileCacheCodec.fileCacheKey("full", `${sroot}/a.md`))),
            null,
            "前置条件：首次组装后 file_cache 域应有行（否则本用例无牙齿）",
        );

        // 项目模板侧改同一路径的正文（不显式固定 mtime：file_cache 读口
        // 命中即无条件返回、全程不比对 mtime，「同路径内容一改就命中陈旧缓存」
        // 本来就是最强形态、也是真实发生的形态）
        await ctx
            .projectVfs(project.id)
            .write(`${proot}/a.md`, `v2-${suffix}`);

        await pullSessionTemplate(session.id);

        const second = await assembleWorkplace(project.id, session.id);
        assert.ok(
            second.includes(`v2-${suffix}`),
            "拉取后组装应注入新正文 v2（核心断言：陈旧 file_cache 不得续命）",
        );
        assert.ok(
            !second.includes(`v1-${suffix}`),
            "拉取后组装不得再注入已被替换掉的旧正文 v1",
        );
    });
});

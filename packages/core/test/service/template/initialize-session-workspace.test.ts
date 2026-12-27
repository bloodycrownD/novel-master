/**
 * core 层直接测：session.create → initializeSessionWorkspace 的整条编排。
 *
 * 覆盖：
 * - (a) session workplace 子树文件/目录/内容与 project template 一致，且 revision 已 seed
 * - (b) worktree 规则经 copyRules 前缀复制到 session workplace
 * - (c) SessionWorkspaceInit.initialize(clearCheckpoints=false) 不清消息快照截断点；
 *      (clearCheckpoints=true) 清空消息快照截断点
 * - (d) 事务回滚：workspace 初始化后出错不残留（session.create 事务边界原子性）
 * - (e) 技能重定位后无排除项：project workplace 全部带入 session，技能天然不在
 *       project workplace（T-SR2）
 *
 * 统一路径模型：全库一棵树，复制链 = `/projects/{pid}/workplace` →
 * `/projects/{pid}/sessions/{sid}/workplace` 同树前缀替换（变更点 16）。
 */

import {  unwrap  } from "../../helpers/result-unwrap.js";
import { Skill } from "../../../src/api/model/skills/skill.js";
import { SkillFrontMatterParser } from "../../../src/api/model/skills/skill-front-matter.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import { TextBlocks, NovelMasterChatMessage } from '@novel-master/core/model/message';
import {  freshCore, getInternalRow  } from "../../helpers/fresh-core.js";
import type { VfsEntryMeta } from "@/api/model/vfs/vfs-entry-meta.js";
import {  SqliteVfsEntryRepository  } from "../../../src/internal/domain/repository/vfs/impl/sqlite-vfs-entry.repository.js";
import { VfsRuleCodec } from "../../../src/internal/domain/component/vfs/vfs-rule-codec.js";
import {  SqliteVfsRevisionRepository  } from "../../../src/internal/domain/repository/vfs/impl/sqlite-vfs-revision.repository.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../../helpers/novel-master-fixture.js";
import { Transactional } from "../../../src/internal/infra/tdbc/transactional.js";
import { TdbcTemplate } from "../../../src/internal/infra/tdbc/logic/tdbc-template.js";

novelMasterTestFixture();

/** 子树内相对形状：把前缀替换两侧的绝对路径剥掉各自根，用于形状比对。 */
const shapeUnder = (root: string, xs: readonly VfsEntryMeta[]): string[] =>
    xs.map((x) => x.path.slice(root.length)).sort();

describe("session create / workspace initialize (core 层)", () => {
    it("(a+b) session workplace 与 template 一致、revision seed、worktree 规则复制", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const fromRoot = `/projects/${project.id}/workplace`;
        const pvfs = ctx.projectVfs(project.id);
        // 非空 template：根目录文件 + 子目录文件（写进 project workplace 子树）
        unwrap(await pvfs.write(`${fromRoot}/a.md`, "A-content"));
        unwrap(await pvfs.write(`${fromRoot}/sub/b.md`, "B-content"));
        // 规则是条目元信息：改规则唯一入口 vfsMetaService.update（整份覆盖，kind 须与条目类型一致）
        const meta = freshCore(ctx.conn).get("vfsMetaService");
        const fromRootEntry = unwrap(await new SqliteVfsEntryRepository(new TdbcTemplate(ctx.conn)).queryByPath(fromRoot));
        if (fromRootEntry == null) {
            assert.fail("project workplace 根条目应存在");
        }
        const fromRootRule = unwrap(VfsRuleCodec.parse(fromRootEntry.entryKind, fromRootEntry.ruleJson));
        if (fromRootRule.kind !== "directory") {
            assert.fail("project workplace 根应是带目录规则的目录");
        }
        unwrap(await meta.update(`${fromRoot}/a.md`, { kind: "file", inclusionMode: "show" }));
        unwrap(await meta.update(fromRoot, { ...fromRootRule, headCount: 3 }));

        // session.create 走 clearCheckpoints=false 的 initializeSessionWorkspace
        const session = unwrap(await ctx.sessions.create(project.id));
        const toRoot = `/projects/${project.id}/sessions/${session.id}/workplace`;
        const svfs = ctx.sessionVfs(project.id, session.id);

        // --- (a) 文件/目录/内容一致 ---
        const paths = unwrap(await svfs.tree(toRoot)).map((e) => e.path).sort();
        // 工具实现不落空目录？这里容忍：只断言 template 里实际文件都在
        for (const p of ["/a.md", "/sub/b.md"]) {
            assert.ok(paths.includes(`${toRoot}${p}`), `session 应包含 ${p}`);
        }
        // 前缀替换后两侧子树形状完全一致
        assert.deepEqual(
            shapeUnder(toRoot, unwrap(await svfs.tree(toRoot))),
            shapeUnder(fromRoot, unwrap(await pvfs.tree(fromRoot))),
            "session workplace 应镜像 project template 整树",
        );
        // 内容一致（版本号两侧各自全局发号、必然不同，只比内容）
        assert.equal(
            unwrap(await svfs.read(`${toRoot}/a.md`)).content,
            unwrap(await pvfs.read(`${fromRoot}/a.md`)).content,
            "会话 /a.md 内容与 template 一致",
        );
        assert.equal(
            unwrap(await svfs.read(`${toRoot}/sub/b.md`)).content,
            unwrap(await pvfs.read(`${fromRoot}/sub/b.md`)).content,
            "会话 /sub/b.md 内容与 template 一致",
        );

        // --- revision 已 seed：每个 live head 都有一条 active revision 行 ---
        const entries = new SqliteVfsEntryRepository(new TdbcTemplate(ctx.conn));
        const revisions = new SqliteVfsRevisionRepository(new TdbcTemplate(ctx.conn));
        for (const p of ["/a.md", "/sub/b.md"]) {
            const entry = unwrap(await entries.queryByPath(`${toRoot}${p}`));
            assert.ok(entry != null, `${p} entry 应存在`);
            const live = unwrap(await svfs.read(`${toRoot}${p}`));
            const rev = unwrap(await revisions.queryByParams({ path: `${toRoot}${p}`, version: live.version }))[0] ?? null;
            assert.ok(rev, `${p} revision (v${live.version}) 应已 seed`);
            assert.equal(rev.status, "active");
        }

        // --- (b) 规则是条目元信息，随整树复制带过去：按规则评估出的列表行核对 ---
        const sRows = unwrap(await freshCore(ctx.conn).get("workplaceManager").materializeLiveView(toRoot)).listRows;
        const fileRow = sRows.find((r) => r.kind === "file" && r.path === `${toRoot}/a.md`);
        if (fileRow?.kind !== "file") {
            assert.fail("按评估行应含 /a.md 文件行");
        }
        assert.equal(fileRow.inclusionMode, "show");
        const dirRow = sRows.find((r) => r.kind === "dir" && r.path === toRoot);
        if (dirRow?.kind !== "dir") {
            assert.fail("按评估行应含会话工作区根目录行");
        }
        assert.equal(dirRow.ruleState, "rule_on");
        const sessionRootEntry = unwrap(await new SqliteVfsEntryRepository(new TdbcTemplate(ctx.conn)).queryByPath(toRoot));
        if (sessionRootEntry == null) {
            assert.fail("session workplace 根条目应存在");
        }
        const sessionRootRule = unwrap(VfsRuleCodec.parse(sessionRootEntry.entryKind, sessionRootEntry.ruleJson));
        if (sessionRootRule.kind !== "directory") {
            assert.fail("session workplace 根应是带目录规则的目录");
        }
        assert.equal(sessionRootRule.headCount, 3, "目录规则（headCount=3）应随复制带入 session");
    });

    it("(c) clearCheckpoints=false 不清 checkpoint；true 清 checkpoint", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        unwrap(await ctx.projectVfs(project.id).write(`/projects/${project.id}/workplace/x.md`, "X"));
        const session = unwrap(await ctx.sessions.create(project.id));
        const toRoot = `/projects/${project.id}/sessions/${session.id}/workplace`;
        const assistant = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("wrote")).build()));
        unwrap(await ctx.sessionVfs(project.id, session.id).write(`${toRoot}/x.md`, "snap"));
        unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, assistant.id));
        const snapshotOf = async (): Promise<string | null> => {
            const rows = await ctx.conn.query<{ snapshot_version: string | null }>("SELECT snapshot_version FROM chat_message WHERE id = ?", [assistant.id]);
            return rows[0]?.snapshot_version ?? null;
        };
        const snapshotBefore = await snapshotOf();
        assert.ok(snapshotBefore != null && snapshotBefore.length > 0, "capture 应写入非空快照截断点");

        // 分支1：create 语义（clearCheckpoints=false）不清截断点。
        // pull 自己开事务、返回 Result（方法签名不带事务参数）。
        unwrap(await getInternalRow("templateManager").pull(project.id, session.id, { clearCheckpoints: false }));
        assert.equal(
            await snapshotOf(),
            snapshotBefore,
            "clearCheckpoints=false 不得清截断点",
        );

        // 分支2：pull 语义（clearCheckpoints=true）清截断点
        unwrap(await getInternalRow("templateManager").pull(project.id, session.id, { clearCheckpoints: true }));
        assert.equal(
            await snapshotOf(),
            null,
            "clearCheckpoints=true 应清截断点",
        );
    });

    it("(d) workspace 初始化随事务回滚不残留", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        await ctx.projectVfs(project.id).write(`/projects/${project.id}/workplace/keep.md`, "KEEP");
        const session = unwrap(await ctx.sessions.create(project.id));
        const toRoot = `/projects/${project.id}/sessions/${session.id}/workplace`;
        const svfs = ctx.sessionVfs(project.id, session.id);

        // 外层事务里取事务内实例做一次 replace + copy（真在写库），然后人为抛错回滚。
        // 回调抛错被收口成 Result.err（AppError message 取 detail 原消息），事务已整体回滚。
        const rolled = await Transactional.execute(async (scope) => {
            unwrap(await scope.get("templateManager").pull(project.id, session.id, { clearCheckpoints: false }));
            throw new Error("boom");
        });
        assert.equal(rolled.ok, false, "人为抛错必须走整体回滚收口");
        if (!rolled.ok) {
            assert.match(rolled.error.message, /boom/, "收口错误必须保留原抛错消息");
        }

        // 回滚后：没有残留的 template 复制（session 保持 create 时那份旧的）
        const read = unwrap(await svfs.read(`${toRoot}/keep.md`));
        assert.equal(read.content, "KEEP");
    });

    it("(e) 技能重定位后无排除项：project 域全部带入 session，技能天然不在 project 域（T-SR2）", async () => {
        const ctx = getNovelMasterTestContext();
        const suffix = testIsolationSuffix();
        const project = unwrap(await ctx.projects.create(`P-${suffix}`));
        const fromRoot = `/projects/${project.id}/workplace`;
        const pvfs = ctx.projectVfs(project.id);
        unwrap(await pvfs.write(`${fromRoot}/a.md`, "A-content"));
        unwrap(await pvfs.write(`${fromRoot}/sub/deep/b.md`, "B-content"));

        // 技能经 SkillService 落项目 meta 域，project workplace 域不再有 /meta/skills 内容
        const skills = freshCore(ctx.conn).get("skillsService");
        const skillSource = `---\nname: my-skill\ndescription: 演示\n---\n\nskill-${suffix}`;
        unwrap(await skills.insert({ skill: new Skill("my-skill", "project", project.id, 1, skillSource, SkillFrontMatterParser.parse(skillSource)) }));
        const entryRepo = new SqliteVfsEntryRepository(new TdbcTemplate(ctx.conn));
        const workplaceRows = unwrap(await entryRepo.queryByPrefix(fromRoot));
        assert.equal(
            workplaceRows.filter((e) => e.path.startsWith(`${fromRoot}/meta/skills`)).length,
            0,
            "技能不应再落 project workplace",
        );
        const metaSkillRows = unwrap(await entryRepo.queryByPrefix(`/projects/${project.id}/meta`));
        assert.ok(
            metaSkillRows.some((e) => e.path === `/projects/${project.id}/meta/skills/my-skill/SKILL.md`),
            "技能应落 /projects/{pid}/meta/skills",
        );

        const session = unwrap(await ctx.sessions.create(project.id));
        const toRoot = `/projects/${project.id}/sessions/${session.id}/workplace`;
        const svfs = ctx.sessionVfs(project.id, session.id);

        // project workplace 全部内容带入 session（无排除项）
        const sessionPaths = unwrap(await svfs.tree(toRoot)).map((e) => e.path);
        assert.ok(sessionPaths.includes(`${toRoot}/a.md`), "普通文件照常带入");
        assert.ok(sessionPaths.includes(`${toRoot}/sub/deep/b.md`), "子目录文件照常带入");
        assert.ok(
            sessionPaths.every((p) => !p.includes("/meta/skills")),
            "技能目录天然不在 project workplace，session 不会带入",
        );
    });
});

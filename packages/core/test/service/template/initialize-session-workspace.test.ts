/**
 * core 层直接测：session.create → initializeSessionWorkspace 的整条编排。
 *
 * 覆盖：
 * - (a) session workplace 子树文件/目录/内容与 project template 一致，且 revision 已 seed
 * - (b) worktree 规则经 copyRules 前缀复制到 session workplace
 * - (c) SessionWorkspaceInit.initialize(clearCheckpoints=false) 不清 checkpoint；
 *      (clearCheckpoints=true) 清空 checkpoint
 * - (d) 事务回滚：workspace 初始化后出错不残留（session.create 事务边界原子性）
 * - (e) 技能重定位后无排除项：project workplace 全部带入 session，技能天然不在
 *       project workplace（T-SR2）
 *
 * 统一路径模型：全库一棵树，复制链 = `/projects/{pid}/workplace` →
 * `/projects/{pid}/sessions/{sid}/workplace` 同树前缀替换（变更点 16）。
 */

import {  unwrap  } from "../../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import { TextBlocks } from "@novel-master/core/model/chat";
import {  SkillsServiceFactory  } from "@novel-master/core/factory";
import {  WorkplaceServiceFactory  } from "@novel-master/core/factory";
import {  SqliteMessageCheckpointRepository  } from "@/internal/domain/repo/message-checkpoint/impl/sqlite-message-checkpoint.repository.js";
import type { VfsListEntry } from "@/internal/domain/model/vfs/vfs-service.js";
import {  SqliteVfsEntryRepository  } from "@/internal/domain/repo/vfs/impl/sqlite-vfs-entry.repository.js";
import {  SqliteVfsRevisionRepository  } from "@/internal/domain/repo/vfs/impl/sqlite-vfs-revision.repository.js";
import {  SessionWorkspaceInit  } from "@/internal/domain/manager/template/initialize-session-workspace.manager.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../../helpers/novel-master-fixture.js";

novelMasterTestFixture();

/** 子树内相对形状：把前缀替换两侧的绝对路径剥掉各自根，用于形状比对。 */
const shapeUnder = (root: string, xs: readonly VfsListEntry[]): string[] =>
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
        const pwt = WorkplaceServiceFactory.create({conn: ctx.conn, rootPath: fromRoot});
        unwrap(await pwt.setFileRule({ path: `${fromRoot}/a.md`, inclusionMode: "show" }));
        unwrap(await pwt.setDirRule({ dirPath: fromRoot, headCount: 3 }));

        // session.create 走 clearCheckpoints=false 的 initializeSessionWorkspace
        const session = unwrap(await ctx.sessions.create(project.id));
        const toRoot = `/projects/${project.id}/sessions/${session.id}/workplace`;
        const svfs = ctx.sessionVfs(project.id, session.id);

        // --- (a) 文件/目录/内容一致 ---
        const paths = unwrap(await svfs.list(toRoot, { recursive: true }))
            .map((e) => e.path)
            .sort();
        // 工具实现不落空目录？这里容忍：只断言 template 里实际文件都在
        for (const p of ["/a.md", "/sub/b.md"]) {
            assert.ok(paths.includes(`${toRoot}${p}`), `session 应包含 ${p}`);
        }
        // 前缀替换后两侧子树形状完全一致
        assert.deepEqual(
            shapeUnder(toRoot, unwrap(await svfs.list(toRoot, { recursive: true }))),
            shapeUnder(fromRoot, unwrap(await pvfs.list(fromRoot, { recursive: true }))),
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
        const entries = new SqliteVfsEntryRepository(ctx.conn);
        const revisions = new SqliteVfsRevisionRepository(ctx.conn);
        for (const p of ["/a.md", "/sub/b.md"]) {
            const entry = unwrap(await entries.findByPath(`${toRoot}${p}`));
            assert.ok(entry != null, `${p} entry 应存在`);
            const live = unwrap(await svfs.read(`${toRoot}${p}`));
            const rev = unwrap(await revisions.findByPathAndVersion(`${toRoot}${p}`, live.version));
            assert.ok(rev, `${p} revision (v${live.version}) 应已 seed`);
            assert.equal(rev.status, "active");
        }

        // --- (b) worktree 规则经 copyRules 前缀复制 ---
        const swt = WorkplaceServiceFactory.create({conn: ctx.conn, rootPath: toRoot});
        const sRows = unwrap(await swt.buildListRows());
        const fileRow = sRows.find((r) => r.kind === "file" && r.path === `${toRoot}/a.md`);
        assert.ok(fileRow);
        assert.equal((fileRow as { inclusionMode?: string }).inclusionMode, "show");
        const dirRow = sRows.find((r) => r.kind === "dir" && r.path === toRoot);
        assert.ok(dirRow);
        assert.equal((dirRow as { ruleState?: string }).ruleState, "rule_on");
    });

    it("(c) clearCheckpoints=false 不清 checkpoint；true 清 checkpoint", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        await ctx.projectVfs(project.id).write(`/projects/${project.id}/workplace/x.md`, "X");
        const session = unwrap(await ctx.sessions.create(project.id));
        const toRoot = `/projects/${project.id}/sessions/${session.id}/workplace`;
        const assistant = unwrap(await ctx.messages.append(
            session.id,
            "assistant",
            TextBlocks.of("wrote"),
        ));
        await ctx.sessionVfs(project.id, session.id).write(`${toRoot}/x.md`, "snap", {
            versionCheck: false,
        });
        unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, assistant.id));
        const checkpoints = new SqliteMessageCheckpointRepository(ctx.conn);
        assert.equal(await checkpoints.hasCheckpoint(session.id, assistant.id), true);

        // 分支1：create 语义（clearCheckpoints=false）不清 checkpoint
        await ctx.conn.transaction(async (tx) => {
            await SessionWorkspaceInit.initialize(tx, project.id, session.id, {
                clearCheckpoints: false,
            });
        });
        assert.equal(
            await checkpoints.hasCheckpoint(session.id, assistant.id),
            true,
            "clearCheckpoints=false 不得清 checkpoint",
        );

        // 分支2：pull 语义（clearCheckpoints=true）清 checkpoint
        await ctx.conn.transaction(async (tx) => {
            await SessionWorkspaceInit.initialize(tx, project.id, session.id, {
                clearCheckpoints: true,
            });
        });
        assert.equal(
            await checkpoints.hasCheckpoint(session.id, assistant.id),
            false,
            "clearCheckpoints=true 应清 checkpoint",
        );
    });

    it("(d) workspace 初始化随事务回滚不残留", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        await ctx.projectVfs(project.id).write(`/projects/${project.id}/workplace/keep.md`, "KEEP");
        const session = unwrap(await ctx.sessions.create(project.id));
        const toRoot = `/projects/${project.id}/sessions/${session.id}/workplace`;
        const svfs = ctx.sessionVfs(project.id, session.id);

        // 事务内做一次 replace + copy（真在写库），然后人为抛错回滚
        await assert.rejects(
            ctx.conn.transaction(async (tx) => {
                await SessionWorkspaceInit.initialize(tx, project.id, session.id, {
                    clearCheckpoints: false,
                });
                throw new Error("boom");
            }),
            /boom/,
        );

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
        const skills = SkillsServiceFactory.create({ conn: ctx.conn });
        unwrap(await skills.writeSkillFile({ domain: "project", name: "my-skill", content: `---\nname: my-skill\ndescription: 演示\n---\n\nskill-${suffix}`, projectId: project.id }));
        const entryRepo = new SqliteVfsEntryRepository(ctx.conn);
        const workplaceRows = await entryRepo.listEntriesUnderPrefix(fromRoot);
        assert.equal(
            workplaceRows.filter((e) => e.path.startsWith(`${fromRoot}/meta/skills`)).length,
            0,
            "技能不应再落 project workplace",
        );
        const metaSkillRows = await entryRepo.listEntriesUnderPrefix(`/projects/${project.id}/meta`);
        assert.ok(
            metaSkillRows.some((e) => e.path === `/projects/${project.id}/meta/skills/my-skill/SKILL.md`),
            "技能应落 /projects/{pid}/meta/skills",
        );

        const session = unwrap(await ctx.sessions.create(project.id));
        const toRoot = `/projects/${project.id}/sessions/${session.id}/workplace`;
        const svfs = ctx.sessionVfs(project.id, session.id);

        // project workplace 全部内容带入 session（无排除项）
        const sessionPaths = unwrap(await svfs.list(toRoot, { recursive: true }))
            .map((e) => e.path);
        assert.ok(sessionPaths.includes(`${toRoot}/a.md`), "普通文件照常带入");
        assert.ok(sessionPaths.includes(`${toRoot}/sub/deep/b.md`), "子目录文件照常带入");
        assert.ok(
            sessionPaths.every((p) => !p.includes("/meta/skills")),
            "技能目录天然不在 project workplace，session 不会带入",
        );
    });
});

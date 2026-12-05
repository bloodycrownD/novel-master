/**
 * handleVfsRename：目录 rename 后迁移 workplace 规则（desktop-rename-ghost-dir）。
 *
 * - 非会话子树（项目 workplace `/projects/{pid}/workplace`）走直调分支；
 * - 会话子树（`/projects/{pid}/sessions/{sid}/…`，统一 tool turn 默认开启）
 *   按「路径前缀 + flag」判据走 executeSessionUserVfsOp 分支，kind 须在
 *   execute 前判定（变更点 37 的 scope 枚举退役改路径前缀）；
 * - 文件 rename 不迁移规则（与 mobile 口径一致）的对照断言。
 * 仿 vfs-delete-handler.test.ts 的 setupDesktopDbTestEnv + 直调 handler 模式。
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { DesktopRuntimeSingleton } from "../src/main/runtime/desktop-runtime-singleton.js";
import { Projects } from "../src/main/ipc/handlers/projects.js";
import { AgentRegistry } from "../src/main/ipc/handlers/agent-registry.js";
import { Agent } from "../src/main/ipc/handlers/agent.js";
import { Sessions } from "../src/main/ipc/handlers/sessions.js";
import { Vfs } from "../src/main/ipc/handlers/vfs.js";
import { Workplace } from "../src/main/ipc/handlers/workplace.js";
import {
    setupDesktopDbTestEnv,
    teardownDesktopDbTestEnv,
} from "./desktop-db-test-env.js";

/** 与默认规则全字段不同的可辨识排序配置，用于断言迁移后原配置保留。 */
const DISTINCT_RULE = {
    sortField: "updated" as const,
    sortOrder: "desc" as const,
    headCount: 3,
    tailCount: 7,
    fillPolicy: "hidden" as const,
};

async function setDirRuleWithDistinctConfig(rootPath: string, dirPath: string): Promise<void> {
    const result = await Workplace.setDirRule({
        rootPath,
        dirPath,
        ...DISTINCT_RULE,
        ruleEnabled: true,
    });
    assert.equal(result.ok, true);
}

describe("handleVfsRename 目录迁移 workplace 规则", () => {
    let tempDir: string;
    let projectId: string;
    let sessionId: string;
    let projectRoot: string;
    let sessionRoot: string;
    let sessionWorkplaceRoot: string;

    before(async () => {
        ({ tempDir } = await setupDesktopDbTestEnv("nm-desktop-vfs-rename-"));

        const project = await Projects.create({ name: "vfs-rename-ipc" });
        assert.equal(project.ok, true);
        if (!project.ok) {
            return;
        }
        projectId = project.data.id;

        // 新 core 下 session 创建要求 workspace 已配置 agent。
        const blank = await AgentRegistry.createBlank();
        assert.equal(blank.ok, true);
        if (blank.ok) {
            await Agent.setCurrent({ agentId: blank.data.agentId });
        }

        const session = await Sessions.create({
            projectId,
            title: "vfs-rename-session",
        });
        assert.equal(session.ok, true);
        if (!session.ok) {
            return;
        }
        sessionId = session.data.id;
        projectRoot = `/projects/${projectId}/workplace`;
        sessionRoot = `/projects/${projectId}/sessions/${sessionId}`;
        sessionWorkplaceRoot = `${sessionRoot}/workplace`;
    });

    after(async () => {
        await teardownDesktopDbTestEnv(tempDir);
    });

    it("项目 workplace（直调分支）：目录 rename 后规则迁移到新路径且保留原配置", async () => {
        const rootPath = projectRoot;
        await Vfs.mkdir({ path: `${projectRoot}/旧项目目录` });
        await Vfs.mkdir({ path: `${projectRoot}/旧项目目录/子目录` });
        await setDirRuleWithDistinctConfig(rootPath, `${projectRoot}/旧项目目录`);
        await setDirRuleWithDistinctConfig(rootPath, `${projectRoot}/旧项目目录/子目录`);

        const result = await Vfs.rename({
            oldPath: `${projectRoot}/旧项目目录`,
            newPath: `${projectRoot}/新项目目录`,
        });
        assert.equal(result.ok, true);

        // 旧路径规则应不存在（rename 语义不留旧行，否则残留渲染成幽灵目录）
        const oldRule = await Workplace.getDirRule({
            rootPath,
            dirPath: `${projectRoot}/旧项目目录`,
        });
        assert.equal(oldRule.ok && oldRule.data == null, true);

        // 新路径规则存在且保留可辨识配置
        const newRule = await Workplace.getDirRule({
            rootPath,
            dirPath: `${projectRoot}/新项目目录`,
        });
        assert.ok(newRule.ok && newRule.data != null);
        assert.equal(newRule.data.ruleEnabled, true);
        assert.equal(newRule.data.sortField, DISTINCT_RULE.sortField);
        assert.equal(newRule.data.sortOrder, DISTINCT_RULE.sortOrder);
        assert.equal(newRule.data.headCount, DISTINCT_RULE.headCount);
        assert.equal(newRule.data.tailCount, DISTINCT_RULE.tailCount);
        assert.equal(newRule.data.fillPolicy, DISTINCT_RULE.fillPolicy);

        // 子目录规则随前缀一起批量迁移
        const subRule = await Workplace.getDirRule({
            rootPath,
            dirPath: `${projectRoot}/新项目目录/子目录`,
        });
        assert.ok(subRule.ok && subRule.data != null);
        assert.equal(subRule.data.sortField, DISTINCT_RULE.sortField);

        // VFS 侧条目确实换到了新路径
        const rtR = await DesktopRuntimeSingleton.get();
        if (!rtR.ok) throw rtR.error;
        const rt = rtR.value;
        const listed = await rt.vfs().list(projectRoot);
        if (!listed.ok) throw listed.error;
        const entries = listed.value;
        assert.ok(entries.some((e) => e.path === `${projectRoot}/新项目目录`));
        assert.ok(!entries.some((e) => e.path === `${projectRoot}/旧项目目录`));
    });

    it("会话子树（userVfsTurn 分支）：目录 rename 后规则同样迁移", async () => {
        const rootPath = sessionWorkplaceRoot;
        const mkdirResult = await Vfs.mkdir({
            path: `${sessionWorkplaceRoot}/旧会话目录`,
        });
        assert.equal(mkdirResult.ok, true);
        // 目录内放一个文件，覆盖「带子项的目录」rename 场景；
        // 纯空目录 rename core 已支持（read 以 IS_DIRECTORY 判目录，
        // 不再依赖子项列表），专项断言见下方空目录用例
        const writeResult = await Vfs.write({
            path: `${sessionWorkplaceRoot}/旧会话目录/内容.md`,
            content: "c",
        });
        assert.equal(writeResult.ok, true);
        await setDirRuleWithDistinctConfig(rootPath, `${sessionWorkplaceRoot}/旧会话目录`);

        const result = await Vfs.rename({
            oldPath: `${sessionWorkplaceRoot}/旧会话目录`,
            newPath: `${sessionWorkplaceRoot}/新会话目录`,
        });
        assert.equal(result.ok, true);

        const oldRule = await Workplace.getDirRule({
            rootPath,
            dirPath: `${sessionWorkplaceRoot}/旧会话目录`,
        });
        assert.equal(oldRule.ok && oldRule.data == null, true);

        const newRule = await Workplace.getDirRule({
            rootPath,
            dirPath: `${sessionWorkplaceRoot}/新会话目录`,
        });
        assert.ok(newRule.ok && newRule.data != null);
        assert.equal(newRule.data.sortField, DISTINCT_RULE.sortField);
        assert.equal(newRule.data.sortOrder, DISTINCT_RULE.sortOrder);

        const rtR = await DesktopRuntimeSingleton.get();
        if (!rtR.ok) throw rtR.error;
        const rt = rtR.value;
        const listed = await rt.vfs().list(sessionWorkplaceRoot);
        if (!listed.ok) throw listed.error;
        const entries = listed.value;
        assert.ok(entries.some((e) => e.path === `${sessionWorkplaceRoot}/新会话目录`));
        assert.ok(!entries.some((e) => e.path === `${sessionWorkplaceRoot}/旧会话目录`));
    });

    it("会话子树（userVfsTurn 分支）：纯空目录 rename 同样成功且规则迁移", async () => {
        const rootPath = sessionWorkplaceRoot;
        // core 已支持空目录 rename：read 以 IS_DIRECTORY 判目录，不再因
        // 「无子项」误报 NOT_FOUND；session 分支（executeSessionUserVfsOp →
        // fs mv → moveVfsPath）与 project 分支共用该能力
        const mkdirResult = await Vfs.mkdir({
            path: `${sessionWorkplaceRoot}/空会话目录`,
        });
        assert.equal(mkdirResult.ok, true);
        await setDirRuleWithDistinctConfig(rootPath, `${sessionWorkplaceRoot}/空会话目录`);

        const result = await Vfs.rename({
            oldPath: `${sessionWorkplaceRoot}/空会话目录`,
            newPath: `${sessionWorkplaceRoot}/改名空会话目录`,
        });
        assert.equal(result.ok, true, "空目录 rename 应成功而非 NOT_FOUND");

        const oldRule = await Workplace.getDirRule({
            rootPath,
            dirPath: `${sessionWorkplaceRoot}/空会话目录`,
        });
        assert.equal(oldRule.ok && oldRule.data == null, true);

        const newRule = await Workplace.getDirRule({
            rootPath,
            dirPath: `${sessionWorkplaceRoot}/改名空会话目录`,
        });
        assert.ok(newRule.ok && newRule.data != null);
        assert.equal(newRule.data.sortField, DISTINCT_RULE.sortField);
        assert.equal(newRule.data.sortOrder, DISTINCT_RULE.sortOrder);

        const rtR = await DesktopRuntimeSingleton.get();
        if (!rtR.ok) throw rtR.error;
        const rt = rtR.value;
        const listed = await rt.vfs().list(sessionWorkplaceRoot);
        if (!listed.ok) throw listed.error;
        assert.ok(listed.value.some((e) => e.path === `${sessionWorkplaceRoot}/改名空会话目录`));
        assert.ok(!listed.value.some((e) => e.path === `${sessionWorkplaceRoot}/空会话目录`));
    });

    it("项目 workplace（对照）：纯空目录 rename 同样成功且规则迁移", async () => {
        const rootPath = projectRoot;
        const mkdirResult = await Vfs.mkdir({
            path: `${projectRoot}/空项目目录`,
        });
        assert.equal(mkdirResult.ok, true);
        await setDirRuleWithDistinctConfig(rootPath, `${projectRoot}/空项目目录`);

        const result = await Vfs.rename({
            oldPath: `${projectRoot}/空项目目录`,
            newPath: `${projectRoot}/改名空项目目录`,
        });
        assert.equal(result.ok, true, "空目录 rename 应成功而非 NOT_FOUND");

        const oldRule = await Workplace.getDirRule({
            rootPath,
            dirPath: `${projectRoot}/空项目目录`,
        });
        assert.equal(oldRule.ok && oldRule.data == null, true);

        const newRule = await Workplace.getDirRule({
            rootPath,
            dirPath: `${projectRoot}/改名空项目目录`,
        });
        assert.ok(newRule.ok && newRule.data != null);
        assert.equal(newRule.data.sortField, DISTINCT_RULE.sortField);

        const rtR = await DesktopRuntimeSingleton.get();
        if (!rtR.ok) throw rtR.error;
        const rt = rtR.value;
        const listed = await rt.vfs().list(projectRoot);
        if (!listed.ok) throw listed.error;
        assert.ok(listed.value.some((e) => e.path === `${projectRoot}/改名空项目目录`));
        assert.ok(!listed.value.some((e) => e.path === `${projectRoot}/空项目目录`));
    });

    it("文件 rename 不迁移规则（对照）：fileRule 留在旧路径", async () => {
        const write = await Vfs.write({
            path: `${sessionWorkplaceRoot}/对照文件.md`,
            content: "content",
        });
        assert.equal(write.ok, true);
        const fileRule = await Workplace.setFileRule({
            rootPath: sessionWorkplaceRoot,
            path: `${sessionWorkplaceRoot}/对照文件.md`,
            inclusionMode: "hide",
        });
        assert.equal(fileRule.ok, true);

        const result = await Vfs.rename({
            oldPath: `${sessionWorkplaceRoot}/对照文件.md`,
            newPath: `${sessionWorkplaceRoot}/改名文件.md`,
        });
        assert.equal(result.ok, true);

        // 规则未跟随文件迁移：列表里新路径行不受旧 hide 规则影响（mobile 同口径）
        const rows = await Workplace.buildListRows({ rootPath: sessionWorkplaceRoot });
        assert.ok(rows.ok);
        const renamed = rows.data.find(
            (r) => r.kind === "file" && r.path === `${sessionWorkplaceRoot}/改名文件.md`,
        );
        assert.ok(renamed != null, "rename 后新路径文件应在列表中");
        if (renamed.kind === "file") {
            assert.notEqual(renamed.inclusionMode, "hide");
        }
    });
});

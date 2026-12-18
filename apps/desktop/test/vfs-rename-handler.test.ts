/**
 * handleVfsRename：规则随条目行一起走（规则存在条目的 rule_json 上，不是独立表）。
 *
 * - 非会话子树（项目 workplace `/projects/{pid}/workplace`）走直调分支；
 * - 会话子树（`/projects/{pid}/sessions/{sid}/…`，统一 tool turn 默认开启）
 *   按「路径前缀 + flag」判据走 userVfsTurn.rename 分支；
 * - 文件 rename 同样保留规则（规则挂在条目本身上）的对照断言。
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

/** 与默认规则全字段不同的可辨识排序配置，用于断言改名后原配置保留。 */
const DISTINCT_RULE = {
    kind: "directory" as const,
    enabled: true,
    sortField: "updated" as const,
    sortOrder: "desc" as const,
    headCount: 3,
    tailCount: 7,
    fillPolicy: "hidden" as const,
};

async function setDirRuleWithDistinctConfig(rootPath: string, dirPath: string): Promise<void> {
    const result = await Workplace.updateRule({ rootPath, path: dirPath, rule: DISTINCT_RULE });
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

        const session = await Sessions.create({ title: "vfs-rename-session", projectId });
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

    it("项目 workplace（直调分支）：目录 rename 后规则跟到新路径且保留原配置", async () => {
        const rootPath = projectRoot;
        await Vfs.mkdir({ path: `${projectRoot}/旧项目目录` });
        await Vfs.mkdir({ path: `${projectRoot}/旧项目目录/子目录` });
        await setDirRuleWithDistinctConfig(rootPath, `${projectRoot}/旧项目目录`);
        await setDirRuleWithDistinctConfig(rootPath, `${projectRoot}/旧项目目录/子目录`);

        const result = await Vfs.rename({ oldPath: `${projectRoot}/旧项目目录`, newPath: `${projectRoot}/新项目目录` });
        assert.equal(result.ok, true);

        // 旧路径已不存在（规则随条目走，没有残留行）
        const oldRule = await Workplace.getRule({ path: `${projectRoot}/旧项目目录` });
        assert.equal(oldRule.ok, false);
        if (!oldRule.ok) {
            assert.equal(oldRule.error.code, "VFS_NOT_FOUND");
        }

        // 新路径规则存在且保留可辨识配置
        const newRule = await Workplace.getRule({ path: `${projectRoot}/新项目目录` });
        assert.equal(newRule.ok, true);
        if (newRule.ok) {
            assert.deepEqual(newRule.data.rule, DISTINCT_RULE);
        }

        // 子目录规则随前缀一起迁移
        const subRule = await Workplace.getRule({ path: `${projectRoot}/新项目目录/子目录` });
        assert.equal(subRule.ok, true);
        if (subRule.ok) {
            assert.deepEqual(subRule.data.rule, DISTINCT_RULE);
        }

        // VFS 侧条目确实换到了新路径
        const rtR = await DesktopRuntimeSingleton.get();
        if (!rtR.ok) throw rtR.error;
        const rt = rtR.value;
        const listed = await rt.vfs().ls(projectRoot);
        if (!listed.ok) throw listed.error;
        const entries = listed.value;
        assert.ok(entries.some((e) => e.path === `${projectRoot}/新项目目录`));
        assert.ok(!entries.some((e) => e.path === `${projectRoot}/旧项目目录`));
    });

    it("会话子树（userVfsTurn 分支）：目录 rename 后规则同样迁移", async () => {
        const rootPath = sessionWorkplaceRoot;
        const mkdirResult = await Vfs.mkdir({ path: `${sessionWorkplaceRoot}/旧会话目录` });
        assert.equal(mkdirResult.ok, true);
        // 目录内放一个文件，覆盖「带子项的目录」rename 场景；
        // 纯空目录 rename core 已支持（read 以 IS_DIRECTORY 判目录，不再依赖子项列表），
        // 专项断言见下方空目录用例
        const writeResult = await Vfs.write({ path: `${sessionWorkplaceRoot}/旧会话目录/内容.md`, content: "c" });
        assert.equal(writeResult.ok, true);
        await setDirRuleWithDistinctConfig(rootPath, `${sessionWorkplaceRoot}/旧会话目录`);

        const result = await Vfs.rename({ oldPath: `${sessionWorkplaceRoot}/旧会话目录`, newPath: `${sessionWorkplaceRoot}/新会话目录` });
        assert.equal(result.ok, true);

        const oldRule = await Workplace.getRule({ path: `${sessionWorkplaceRoot}/旧会话目录` });
        assert.equal(oldRule.ok, false);
        if (!oldRule.ok) {
            assert.equal(oldRule.error.code, "VFS_NOT_FOUND");
        }

        const newRule = await Workplace.getRule({ path: `${sessionWorkplaceRoot}/新会话目录` });
        assert.equal(newRule.ok, true);
        if (newRule.ok) {
            assert.deepEqual(newRule.data.rule, DISTINCT_RULE);
        }

        const rtR = await DesktopRuntimeSingleton.get();
        if (!rtR.ok) throw rtR.error;
        const rt = rtR.value;
        const listed = await rt.vfs().ls(sessionWorkplaceRoot);
        if (!listed.ok) throw listed.error;
        const entries = listed.value;
        assert.ok(entries.some((e) => e.path === `${sessionWorkplaceRoot}/新会话目录`));
        assert.ok(!entries.some((e) => e.path === `${sessionWorkplaceRoot}/旧会话目录`));
    });

    it("会话子树（userVfsTurn 分支）：纯空目录 rename 同样成功且规则迁移", async () => {
        const rootPath = sessionWorkplaceRoot;
        // core 已支持空目录 rename：read 以 IS_DIRECTORY 判目录，不再因
        // 「无子项」误报 NOT_FOUND
        const mkdirResult = await Vfs.mkdir({ path: `${sessionWorkplaceRoot}/空会话目录` });
        assert.equal(mkdirResult.ok, true);
        await setDirRuleWithDistinctConfig(rootPath, `${sessionWorkplaceRoot}/空会话目录`);

        const result = await Vfs.rename({ oldPath: `${sessionWorkplaceRoot}/空会话目录`, newPath: `${sessionWorkplaceRoot}/改名空会话目录` });
        assert.equal(result.ok, true, "空目录 rename 应成功而非 NOT_FOUND");

        const oldRule = await Workplace.getRule({ path: `${sessionWorkplaceRoot}/空会话目录` });
        assert.equal(oldRule.ok, false);

        const newRule = await Workplace.getRule({ path: `${sessionWorkplaceRoot}/改名空会话目录` });
        assert.equal(newRule.ok, true);
        if (newRule.ok) {
            assert.deepEqual(newRule.data.rule, DISTINCT_RULE);
        }

        const rtR = await DesktopRuntimeSingleton.get();
        if (!rtR.ok) throw rtR.error;
        const rt = rtR.value;
        const listed = await rt.vfs().ls(sessionWorkplaceRoot);
        if (!listed.ok) throw listed.error;
        assert.ok(listed.value.some((e) => e.path === `${sessionWorkplaceRoot}/改名空会话目录`));
        assert.ok(!listed.value.some((e) => e.path === `${sessionWorkplaceRoot}/空会话目录`));
    });

    it("项目 workplace（对照）：纯空目录 rename 同样成功且规则迁移", async () => {
        const rootPath = projectRoot;
        const mkdirResult = await Vfs.mkdir({ path: `${projectRoot}/空项目目录` });
        assert.equal(mkdirResult.ok, true);
        await setDirRuleWithDistinctConfig(rootPath, `${projectRoot}/空项目目录`);

        const result = await Vfs.rename({ oldPath: `${projectRoot}/空项目目录`, newPath: `${projectRoot}/改名空项目目录` });
        assert.equal(result.ok, true, "空目录 rename 应成功而非 NOT_FOUND");

        const oldRule = await Workplace.getRule({ path: `${projectRoot}/空项目目录` });
        assert.equal(oldRule.ok, false);

        const newRule = await Workplace.getRule({ path: `${projectRoot}/改名空项目目录` });
        assert.equal(newRule.ok, true);
        if (newRule.ok) {
            assert.deepEqual(newRule.data.rule, DISTINCT_RULE);
        }

        const rtR = await DesktopRuntimeSingleton.get();
        if (!rtR.ok) throw rtR.error;
        const rt = rtR.value;
        const listed = await rt.vfs().ls(projectRoot);
        if (!listed.ok) throw listed.error;
        assert.ok(listed.value.some((e) => e.path === `${projectRoot}/改名空项目目录`));
        assert.ok(!listed.value.some((e) => e.path === `${projectRoot}/空项目目录`));
    });

    it("文件 rename 规则随条目走：file 规则跟到新路径", async () => {
        const write = await Vfs.write({ path: `${sessionWorkplaceRoot}/对照文件.md`, content: "content" });
        assert.equal(write.ok, true);
        const fileRule = await Workplace.updateRule({
            rootPath: sessionWorkplaceRoot,
            path: `${sessionWorkplaceRoot}/对照文件.md`,
            rule: { kind: "file", inclusionMode: "hide" },
        });
        assert.equal(fileRule.ok, true);

        const result = await Vfs.rename({ oldPath: `${sessionWorkplaceRoot}/对照文件.md`, newPath: `${sessionWorkplaceRoot}/改名文件.md` });
        assert.equal(result.ok, true);

        const oldRule = await Workplace.getRule({ path: `${sessionWorkplaceRoot}/对照文件.md` });
        assert.equal(oldRule.ok, false);
        const newRule = await Workplace.getRule({ path: `${sessionWorkplaceRoot}/改名文件.md` });
        assert.equal(newRule.ok, true);
        if (newRule.ok) {
            assert.deepEqual(newRule.data.rule, { kind: "file", inclusionMode: "hide" });
        }
    });
});

/**
 * T-D1：删除后条目与规则一起消失（desktop 侧）。
 *
 * 规则存在条目的 rule_json 上：删掉条目就没有规则可查，
 * 项目图 workplace 直删分支与会话子树（userVfsTurn）分支同口径。
 *
 * 仿 vfs-rename-handler.test.ts 的 setupDesktopDbTestEnv + 直调 handler 模式。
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
import type { DesktopNovelMasterRuntime } from "../src/main/runtime/desktop-runtime-singleton.js";
import {
    setupDesktopDbTestEnv,
    teardownDesktopDbTestEnv,
} from "./desktop-db-test-env.js";

const DISTINCT_DIR_RULE = {
    kind: "directory" as const,
    enabled: true,
    sortField: "updated" as const,
    sortOrder: "desc" as const,
    headCount: 3,
    tailCount: 7,
    fillPolicy: "hidden" as const,
};

describe("T-D1 Vfs.remove 后条目与规则一起消失", () => {
    let tempDir: string;
    let projectId: string;
    let sessionId: string;
    let projectRoot: string;
    let sessionWorkplaceRoot: string;
    let rt: DesktopNovelMasterRuntime;

    before(async () => {
        ({ tempDir } = await setupDesktopDbTestEnv("nm-desktop-vfs-rule-cleanup-"));

        const project = await Projects.create({ name: "vfs-rule-cleanup" });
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

        const session = await Sessions.create({ projectId, title: "vfs-rule-cleanup-session" });
        assert.equal(session.ok, true);
        if (!session.ok) {
            return;
        }
        sessionId = session.data.id;
        projectRoot = `/projects/${projectId}/workplace`;
        sessionWorkplaceRoot = `/projects/${projectId}/sessions/${sessionId}/workplace`;

        const rtR = await DesktopRuntimeSingleton.get();
        if (!rtR.ok) throw rtR.error;
        rt = rtR.value;
    });

    after(async () => {
        await teardownDesktopDbTestEnv(tempDir);
    });

    it("非会话分支：删带规则目录后条目与其下子目录规则一并消失", async () => {
        await Vfs.mkdir({ path: `${projectRoot}/清理目录` });
        await Vfs.mkdir({ path: `${projectRoot}/清理目录/子目录` });
        const setRule = await Workplace.updateRule({ rootPath: projectRoot, path: `${projectRoot}/清理目录`, rule: DISTINCT_DIR_RULE });
        assert.equal(setRule.ok, true);
        const setSubRule = await Workplace.updateRule({ rootPath: projectRoot, path: `${projectRoot}/清理目录/子目录`, rule: DISTINCT_DIR_RULE });
        assert.equal(setSubRule.ok, true);

        const result = await Vfs.remove({ path: `${projectRoot}/清理目录` });
        assert.equal(result.ok, true);

        const listed = await rt.vfs().ls(projectRoot);
        if (!listed.ok) throw listed.error;
        assert.ok(!listed.value.some((e) => e.path === `${projectRoot}/清理目录`));

        const oldRule = await Workplace.getRule({ path: `${projectRoot}/清理目录` });
        assert.equal(oldRule.ok, false);
        if (!oldRule.ok) {
            assert.equal(oldRule.error.code, "VFS_NOT_FOUND");
        }
        const subRule = await Workplace.getRule({ path: `${projectRoot}/清理目录/子目录` });
        assert.equal(subRule.ok, false);
        if (!subRule.ok) {
            assert.equal(subRule.error.code, "VFS_NOT_FOUND");
        }
    });

    it("会话分支：删带规则目录后条目与规则一起消失", async () => {
        await Vfs.mkdir({ path: `${sessionWorkplaceRoot}/会话清理目录` });
        await Vfs.write({ path: `${sessionWorkplaceRoot}/会话清理目录/内容.md`, content: "c" });
        const setRule = await Workplace.updateRule({ rootPath: sessionWorkplaceRoot, path: `${sessionWorkplaceRoot}/会话清理目录`, rule: DISTINCT_DIR_RULE });
        assert.equal(setRule.ok, true);

        const result = await Vfs.remove({ path: `${sessionWorkplaceRoot}/会话清理目录` });
        assert.equal(result.ok, true);

        const listed = await rt.vfs().ls(sessionWorkplaceRoot);
        if (!listed.ok) throw listed.error;
        assert.ok(!listed.value.some((e) => e.path === `${sessionWorkplaceRoot}/会话清理目录`));
        const rule = await Workplace.getRule({ path: `${sessionWorkplaceRoot}/会话清理目录` });
        assert.equal(rule.ok, false);
        if (!rule.ok) {
            assert.equal(rule.error.code, "VFS_NOT_FOUND");
        }
    });
});

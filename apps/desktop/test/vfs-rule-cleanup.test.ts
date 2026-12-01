/**
 * T-D1：删除与规则清理同事务（desktop 侧）。
 *
 * - 非会话分支：规则清理并入 VfsService.delete 的事务（ruleScope 通道），
 *   handler 不再删除后单独调规则服务——注入 deleteRules 失败也不影响删除成功；
 * - 会话分支（userVfsTurn 通道）：删除后仍清理规则，清理失败以错误返回；
 * - 目录改名 renameRules 失败以错误返回（不并入 VFS 改名事务：move 已生效）。
 *
 * 仿 vfs-rename-handler.test.ts 的 setupDesktopDbTestEnv + 直调 handler 模式；
 * 规则服务故障注入经 rt.workplace 的单例对象方法覆盖（还原见 restore）。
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
import type { DesktopNovelMasterRuntime } from "../src/main/runtime/types.js";
import type { VfsScope } from "@novel-master/core/vfs";
import { AppError, Result } from "@novel-master/core/errors";
import {
    setupDesktopDbTestEnv,
    teardownDesktopDbTestEnv,
} from "./desktop-db-test-env.js";

/** 覆盖 rt.workplace 返回实例上的单个方法（故障注入），返回还原函数。 */
function injectWorkplaceFailure(rt: DesktopNovelMasterRuntime, method: "deleteRules" | "renameRules", detail: string): () => void {
    const original = rt.workplace;
    rt.workplace = (scope: VfsScope) => {
        const wt = original.call(rt, scope);
        Object.assign(wt, { [method]: async () => Result.err(new AppError("INFRA_UNEXPECTED_ERROR", { detail })) });
        return wt;
    };
    return () => {
        rt.workplace = original;
    };
}

describe("T-D1 Vfs.remove/rename 的规则清理", () => {
    let tempDir: string;
    let projectId: string;
    let sessionId: string;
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

        const rtR = await DesktopRuntimeSingleton.get();
        if (!rtR.ok) throw rtR.error;
        rt = rtR.value;
    });

    after(async () => {
        await teardownDesktopDbTestEnv(tempDir);
    });

    it("非会话分支：删带规则目录后文件与规则同时消失（事务内清理）", async () => {
        const scope = { workspaceScope: "session" as const, projectId };
        await Vfs.mkdir({ ...scope, path: "/清理目录" });
        await Vfs.mkdir({ ...scope, path: "/清理目录/子目录" });
        const setRule = await Workplace.setDirRule({ ...scope, logicalPath: "/清理目录", sortField: "updated", sortOrder: "desc", headCount: 3, tailCount: 7, fillPolicy: "hidden", ruleEnabled: true });
        assert.equal(setRule.ok, true);
        const setSubRule = await Workplace.setDirRule({ ...scope, logicalPath: "/清理目录/子目录", sortField: "updated", sortOrder: "asc", headCount: 1, tailCount: 2, fillPolicy: "hidden", ruleEnabled: true });
        assert.equal(setSubRule.ok, true);

        const result = await Vfs.remove({ ...scope, path: "/清理目录" });
        assert.equal(result.ok, true);

        const listed = await rt.projectVfs(projectId).list("/");
        if (!listed.ok) throw listed.error;
        assert.ok(!listed.value.some((e) => e.path === "/清理目录"));

        const oldRule = await Workplace.getDirRule({ ...scope, logicalPath: "/清理目录" });
        assert.equal(oldRule.ok && oldRule.data == null, true);
        const subRule = await Workplace.getDirRule({ ...scope, logicalPath: "/清理目录/子目录" });
        assert.equal(subRule.ok && subRule.data == null, true);
    });

    it("非会话分支不再单独调规则服务：注入 deleteRules 失败也不影响删除", async () => {
        const scope = { workspaceScope: "session" as const, projectId };
        await Vfs.mkdir({ ...scope, path: "/注入目录" });
        await Vfs.write({ ...scope, path: "/注入目录/内容.md", content: "c" });
        const setRule = await Workplace.setDirRule({ ...scope, logicalPath: "/注入目录", sortField: "name", sortOrder: "asc", headCount: 0, tailCount: 0, fillPolicy: "hidden", ruleEnabled: true });
        assert.equal(setRule.ok, true);

        // 若 handler 回退成「删除后单独调规则服务」，注入的失败会冒成删除错误；
        // 走 ruleScope 事务通道时该注入根本不会被调用。
        const restore = injectWorkplaceFailure(rt, "deleteRules", "注入 deleteRules 失败");
        try {
            const result = await Vfs.remove({ ...scope, path: "/注入目录" });
            assert.equal(result.ok, true, "非会话分支删除不应依赖单独的规则服务调用");
        } finally {
            restore();
        }

        const listed = await rt.projectVfs(projectId).list("/");
        if (!listed.ok) throw listed.error;
        assert.ok(!listed.value.some((e) => e.path === "/注入目录"));
        const rule = await Workplace.getDirRule({ ...scope, logicalPath: "/注入目录" });
        assert.equal(rule.ok && rule.data == null, true);
    });

    it("会话分支：删除后仍清理规则", async () => {
        const scope = { workspaceScope: "chat" as const, projectId, sessionId };
        await Vfs.mkdir({ ...scope, path: "/会话清理目录" });
        await Vfs.write({ ...scope, path: "/会话清理目录/内容.md", content: "c" });
        const setRule = await Workplace.setDirRule({ ...scope, logicalPath: "/会话清理目录", sortField: "name", sortOrder: "asc", headCount: 0, tailCount: 0, fillPolicy: "hidden", ruleEnabled: true });
        assert.equal(setRule.ok, true);

        const result = await Vfs.remove({ ...scope, path: "/会话清理目录" });
        assert.equal(result.ok, true);

        const listed = await rt.sessionVfs(projectId, sessionId).list("/");
        if (!listed.ok) throw listed.error;
        assert.ok(!listed.value.some((e) => e.path === "/会话清理目录"));
        const rule = await Workplace.getDirRule({ ...scope, logicalPath: "/会话清理目录" });
        assert.equal(rule.ok && rule.data == null, true);
    });

    it("会话分支：规则清理失败时返回错误", async () => {
        const scope = { workspaceScope: "chat" as const, projectId, sessionId };
        await Vfs.mkdir({ ...scope, path: "/会话注入目录" });
        const setRule = await Workplace.setDirRule({ ...scope, logicalPath: "/会话注入目录", sortField: "name", sortOrder: "asc", headCount: 0, tailCount: 0, fillPolicy: "hidden", ruleEnabled: true });
        assert.equal(setRule.ok, true);

        const restore = injectWorkplaceFailure(rt, "deleteRules", "注入会话域 deleteRules 失败");
        try {
            const result = await Vfs.remove({ ...scope, path: "/会话注入目录" });
            assert.equal(result.ok, false, "会话分支规则清理失败应以错误返回");
            if (result.ok) return;
            assert.equal(result.error.code, "INFRA_UNEXPECTED_ERROR");
        } finally {
            restore();
        }

        // 删除（userVfsTurn 通道）已先于清理执行：条目消失、注入未真删故规则行仍在
        const listed = await rt.sessionVfs(projectId, sessionId).list("/");
        if (!listed.ok) throw listed.error;
        assert.ok(!listed.value.some((e) => e.path === "/会话注入目录"));
        const rule = await Workplace.getDirRule({ ...scope, logicalPath: "/会话注入目录" });
        assert.ok(rule.ok && rule.data != null);
    });

    it("目录改名：renameRules 失败以错误返回，VFS 改名已生效", async () => {
        const scope = { workspaceScope: "session" as const, projectId };
        await Vfs.mkdir({ ...scope, path: "/改名注入目录" });
        const setRule = await Workplace.setDirRule({ ...scope, logicalPath: "/改名注入目录", sortField: "name", sortOrder: "asc", headCount: 0, tailCount: 0, fillPolicy: "hidden", ruleEnabled: true });
        assert.equal(setRule.ok, true);

        const restore = injectWorkplaceFailure(rt, "renameRules", "注入 renameRules 失败");
        try {
            const result = await Vfs.rename({ ...scope, oldPath: "/改名注入目录", newPath: "/改名注入后目录" });
            assert.equal(result.ok, false, "目录改名规则迁移失败应以错误返回");
            if (result.ok) return;
            assert.equal(result.error.code, "INFRA_UNEXPECTED_ERROR");
        } finally {
            restore();
        }

        // 规则迁移不并入 VFS 改名事务：move 已生效
        const listed = await rt.projectVfs(projectId).list("/");
        if (!listed.ok) throw listed.error;
        assert.ok(listed.value.some((e) => e.path === "/改名注入后目录"));
        const rule = await Workplace.getDirRule({ ...scope, logicalPath: "/改名注入目录" });
        assert.ok(rule.ok && rule.data != null);
    });

    it("文件改名不触发 renameRules：注入失败也不影响文件改名", async () => {
        const scope = { workspaceScope: "session" as const, projectId };
        await Vfs.write({ ...scope, path: "/改名注入文件.md", content: "c" });

        const restore = injectWorkplaceFailure(rt, "renameRules", "注入文件改名 renameRules 失败");
        try {
            const result = await Vfs.rename({ ...scope, oldPath: "/改名注入文件.md", newPath: "/改名注入文件后.md" });
            assert.equal(result.ok, true, "文件改名不走规则迁移，注入不应生效");
        } finally {
            restore();
        }

        const listed = await rt.projectVfs(projectId).list("/");
        if (!listed.ok) throw listed.error;
        assert.ok(listed.value.some((e) => e.path === "/改名注入文件后.md"));
    });
});

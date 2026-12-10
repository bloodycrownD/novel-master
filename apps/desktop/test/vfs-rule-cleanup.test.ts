/**
 * T-D1：删除与规则清理（desktop 侧）。
 *
 * - 非会话分支：规则清理并入 VfsService.delete 的事务（cleanupRules 通道），
 *   handler 不再删除后单独调规则服务——注入 deleteRules 失败也不影响删除成功；
 * - 会话分支（userVfsTurn 通道，按路径前缀判据）：删除后仍清理规则，清理失败以错误返回；
 * - 目录改名 renameRules 失败以错误返回（不并入 VFS 改名事务：move 已生效）。
 *
 * 仿 vfs-rename-handler.test.ts 的 setupDesktopDbTestEnv + 直调 handler 模式；
 * 规则服务故障注入经 rt.workplace 工厂覆盖（还原见 restore）。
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
import type { WorkplaceService } from "@novel-master/core/service/workplace";
import { AppError, Result } from "@novel-master/core/common";
import {
    setupDesktopDbTestEnv,
    teardownDesktopDbTestEnv,
} from "./desktop-db-test-env.js";

/**
 * 故障注入（覆盖规则服务单个方法），返回还原函数。
 *
 * R4 下沉后规则清理有两条通道，注入必须双双覆盖：
 * - 改名 / 项目分支仍消费 rt.workplace 工厂（WorkplaceOpsService.migrateRulesForRename
 *   与 VfsParts.deleteEntry 的 cleanupRules 事务通道）；
 * - 会话分支（userVfsTurn）的 deleteRules 走核心 manager 装配闭包
 *   `manager.deps.workplaceAt`（createUserVfsTurnBundle 内部直构，不经 rt.workplace）
 *   ——注入点跟到该 deps（desktop 测试基座的对象属性替换缝），仍检查原来那件事。
 */
function injectWorkplaceFailure(rt: DesktopNovelMasterRuntime, method: "deleteRules" | "renameRules", detail: string): () => void {
    const brokenMethod = async () => Result.err(new AppError("INFRA_UNEXPECTED_ERROR", { detail }));
    const originalFactory = rt.workplace;
    rt.workplace = (rootPath: string) => {
        const wt = originalFactory.call(rt, rootPath);
        Object.assign(wt, { [method]: brokenMethod } satisfies Partial<WorkplaceService>);
        return wt;
    };
    const turnDeps = (rt.userVfsTurn as unknown as { manager: { deps: { workplaceAt: typeof rt.workplace } } }).manager.deps;
    const originalWorkplaceAt = turnDeps.workplaceAt;
    turnDeps.workplaceAt = (rootPath: string) => {
        const wt = originalWorkplaceAt(rootPath);
        Object.assign(wt, { [method]: brokenMethod } satisfies Partial<WorkplaceService>);
        return wt;
    };
    return () => {
        rt.workplace = originalFactory;
        turnDeps.workplaceAt = originalWorkplaceAt;
    };
}

describe("T-D1 Vfs.remove/rename 的规则清理", () => {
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

    it("非会话分支：删带规则目录后文件与规则同时消失（事务内清理）", async () => {
        await Vfs.mkdir({ path: `${projectRoot}/清理目录` });
        await Vfs.mkdir({ path: `${projectRoot}/清理目录/子目录` });
        const setRule = await Workplace.setDirRule({ rootPath: projectRoot, dirPath: `${projectRoot}/清理目录`, sortField: "updated", sortOrder: "desc", headCount: 3, tailCount: 7, fillPolicy: "hidden", ruleEnabled: true });
        assert.equal(setRule.ok, true);
        const setSubRule = await Workplace.setDirRule({ rootPath: projectRoot, dirPath: `${projectRoot}/清理目录/子目录`, sortField: "updated", sortOrder: "asc", headCount: 1, tailCount: 2, fillPolicy: "hidden", ruleEnabled: true });
        assert.equal(setSubRule.ok, true);

        const result = await Vfs.remove({ path: `${projectRoot}/清理目录` });
        assert.equal(result.ok, true);

        const listed = await rt.vfs().list(projectRoot);
        if (!listed.ok) throw listed.error;
        assert.ok(!listed.value.some((e) => e.path === `${projectRoot}/清理目录`));

        const oldRule = await Workplace.getDirRule({ rootPath: projectRoot, dirPath: `${projectRoot}/清理目录` });
        assert.equal(oldRule.ok && oldRule.data == null, true);
        const subRule = await Workplace.getDirRule({ rootPath: projectRoot, dirPath: `${projectRoot}/清理目录/子目录` });
        assert.equal(subRule.ok && subRule.data == null, true);
    });

    it("非会话分支不再单独调规则服务：注入 deleteRules 失败也不影响删除", async () => {
        await Vfs.mkdir({ path: `${projectRoot}/注入目录` });
        await Vfs.write({ path: `${projectRoot}/注入目录/内容.md`, content: "c" });
        const setRule = await Workplace.setDirRule({ rootPath: projectRoot, dirPath: `${projectRoot}/注入目录`, sortField: "name", sortOrder: "asc", headCount: 0, tailCount: 0, fillPolicy: "hidden", ruleEnabled: true });
        assert.equal(setRule.ok, true);

        // 若 handler 回退成「删除后单独调规则服务」，注入的失败会冒成删除错误；
        // 走 cleanupRules 事务通道时该注入根本不会被调用。
        const restore = injectWorkplaceFailure(rt, "deleteRules", "注入 deleteRules 失败");
        try {
            const result = await Vfs.remove({ path: `${projectRoot}/注入目录` });
            assert.equal(result.ok, true, "非会话分支删除不应依赖单独的规则服务调用");
        } finally {
            restore();
        }

        const listed = await rt.vfs().list(projectRoot);
        if (!listed.ok) throw listed.error;
        assert.ok(!listed.value.some((e) => e.path === `${projectRoot}/注入目录`));
        const rule = await Workplace.getDirRule({ rootPath: projectRoot, dirPath: `${projectRoot}/注入目录` });
        assert.equal(rule.ok && rule.data == null, true);
    });

    it("会话分支：删除后仍清理规则", async () => {
        await Vfs.mkdir({ path: `${sessionWorkplaceRoot}/会话清理目录` });
        await Vfs.write({ path: `${sessionWorkplaceRoot}/会话清理目录/内容.md`, content: "c" });
        const setRule = await Workplace.setDirRule({ rootPath: sessionWorkplaceRoot, dirPath: `${sessionWorkplaceRoot}/会话清理目录`, sortField: "name", sortOrder: "asc", headCount: 0, tailCount: 0, fillPolicy: "hidden", ruleEnabled: true });
        assert.equal(setRule.ok, true);

        const result = await Vfs.remove({ path: `${sessionWorkplaceRoot}/会话清理目录` });
        assert.equal(result.ok, true);

        const listed = await rt.vfs().list(sessionWorkplaceRoot);
        if (!listed.ok) throw listed.error;
        assert.ok(!listed.value.some((e) => e.path === `${sessionWorkplaceRoot}/会话清理目录`));
        const rule = await Workplace.getDirRule({ rootPath: sessionWorkplaceRoot, dirPath: `${sessionWorkplaceRoot}/会话清理目录` });
        assert.equal(rule.ok && rule.data == null, true);
    });

    it("会话分支：规则清理失败时返回错误", async () => {
        await Vfs.mkdir({ path: `${sessionWorkplaceRoot}/会话注入目录` });
        const setRule = await Workplace.setDirRule({ rootPath: sessionWorkplaceRoot, dirPath: `${sessionWorkplaceRoot}/会话注入目录`, sortField: "name", sortOrder: "asc", headCount: 0, tailCount: 0, fillPolicy: "hidden", ruleEnabled: true });
        assert.equal(setRule.ok, true);

        const restore = injectWorkplaceFailure(rt, "deleteRules", "注入会话域 deleteRules 失败");
        try {
            const result = await Vfs.remove({ path: `${sessionWorkplaceRoot}/会话注入目录` });
            assert.equal(result.ok, false, "会话分支规则清理失败应以错误返回");
            if (result.ok) return;
            assert.equal(result.error.code, "INFRA_UNEXPECTED_ERROR");
        } finally {
            restore();
        }

        // 删除（userVfsTurn 通道）已先于清理执行：条目消失、注入未真删故规则行仍在
        const listed = await rt.vfs().list(sessionWorkplaceRoot);
        if (!listed.ok) throw listed.error;
        assert.ok(!listed.value.some((e) => e.path === `${sessionWorkplaceRoot}/会话注入目录`));
        const rule = await Workplace.getDirRule({ rootPath: sessionWorkplaceRoot, dirPath: `${sessionWorkplaceRoot}/会话注入目录` });
        assert.ok(rule.ok && rule.data != null);
    });

    it("目录改名：renameRules 失败以错误返回，VFS 改名已生效", async () => {
        await Vfs.mkdir({ path: `${projectRoot}/改名注入目录` });
        const setRule = await Workplace.setDirRule({ rootPath: projectRoot, dirPath: `${projectRoot}/改名注入目录`, sortField: "name", sortOrder: "asc", headCount: 0, tailCount: 0, fillPolicy: "hidden", ruleEnabled: true });
        assert.equal(setRule.ok, true);

        const restore = injectWorkplaceFailure(rt, "renameRules", "注入 renameRules 失败");
        try {
            const result = await Vfs.rename({ oldPath: `${projectRoot}/改名注入目录`, newPath: `${projectRoot}/改名注入后目录` });
            assert.equal(result.ok, false, "目录改名规则迁移失败应以错误返回");
            if (result.ok) return;
            assert.equal(result.error.code, "INFRA_UNEXPECTED_ERROR");
        } finally {
            restore();
        }

        // 规则迁移不并入 VFS 改名事务：move 已生效
        const listed = await rt.vfs().list(projectRoot);
        if (!listed.ok) throw listed.error;
        assert.ok(listed.value.some((e) => e.path === `${projectRoot}/改名注入后目录`));
        const rule = await Workplace.getDirRule({ rootPath: projectRoot, dirPath: `${projectRoot}/改名注入目录` });
        assert.ok(rule.ok && rule.data != null);
    });

    it("文件改名不触发 renameRules：注入失败也不影响文件改名", async () => {
        await Vfs.write({ path: `${projectRoot}/改名注入文件.md`, content: "c" });

        const restore = injectWorkplaceFailure(rt, "renameRules", "注入文件改名 renameRules 失败");
        try {
            const result = await Vfs.rename({ oldPath: `${projectRoot}/改名注入文件.md`, newPath: `${projectRoot}/改名注入文件后.md` });
            assert.equal(result.ok, true, "文件改名不走规则迁移，注入不应生效");
        } finally {
            restore();
        }

        const listed = await rt.vfs().list(projectRoot);
        if (!listed.ok) throw listed.error;
        assert.ok(listed.value.some((e) => e.path === `${projectRoot}/改名注入文件后.md`));
    });
});


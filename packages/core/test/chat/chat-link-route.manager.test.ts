/**
 * R9 聊天链接路由编排（ChatLinkRouter）——根推导与候选根探测三条主路径
 * （service-rules spec §二 R9 定案：根推导进核心、探测通道装配期注入）。
 *
 * 期望值取自基线侧同输入的结果（起点 desktop vfs-path.ts:102-114 的探测编排：
 * 命中层返回「根 join 归一化目标」的树内绝对路径；全未命中返回归一化目标）。
 * 层级序列传 desktop 现值（会话→项目→全局）；session 层缺 sessionId 由核心按
 * 前置条件跳过（与基线 `projectId != null && sessionId != null` 守卫逐字对齐）。
 *
 * @module test/chat/chat-link-route
 */
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  ChatLinkRouter  } from "../../src/internal/domain/manager/chat/chat-link-route.manager.js";
import {  VfsRoots  } from "../../src/api/model/vfs/vfs-roots.js";
import {  Result  } from "../../src/api/common/errors/result.js";
import {  AppError  } from "../../src/api/common/errors/app-error.js";
import type { VfsManager } from "../../src/internal/domain/manager/vfs/vfs.manager.js";
import type { VfsEntryMeta } from "../../src/api/model/vfs/vfs-entry-meta.js";
// di 测试改道（对象装配方案「测试」节）：探测通道改经登记表 vfsManager 行取件，假件经
// registerInternalRow 登记假行。
import {  ensureCoreContainerBound, registerInternalRow  } from "../helpers/fresh-core.js";

// 纯单测不装代：把登记表实例补绑给 src 侧 CoreContainer 取件口（幂等），否则管理器取件抛未绑定。
ensureCoreContainerBound();

/** href 原文（resolve 输入）；resolve 归一化产物带前导 `/`（Path.normalize 既定行为）。 */
const TARGET = "notes/a.md";
const PROJECT_ID = "p-1";
const SESSION_ID = "s-1";

/** 探测只读条目的 path 与 kind；其余字段假件不填。 */
type ListedEntry = Pick<VfsEntryMeta, "path" | "kind">;

/** 假树管理器：按父目录给条目（missingDirs 模拟父目录不存在的 ls err 分支）。 */
function stubVfs(entriesByDir: Readonly<Record<string, readonly ListedEntry[]>>, missingDirs: readonly string[] = []): Pick<VfsManager, "ls"> {
    return {
        ls: async (dir: string) => (missingDirs.includes(dir)
            ? Result.err(new AppError("VFS_NOT_FOUND", { detail: dir }))
            : Result.ok([...(entriesByDir[dir] ?? [])] as VfsEntryMeta[])),
    };
}

/** 登记本用例的假 vfsManager 行（register 只盖同名，每用例各盖各的探测树）。 */
function stubVfsRow(entriesByDir: Readonly<Record<string, readonly ListedEntry[]>>, missingDirs: readonly string[] = []): void {
    registerInternalRow("vfsManager", stubVfs(entriesByDir, missingDirs) as VfsManager);
}

describe("R9 链接路由编排（ChatLinkRouter.route）", () => {
    it("带 sessionId 命中会话根：返回会话根 join 目标的树内绝对路径", async () => {
        const sessionRoot = VfsRoots.sessionWorkplace(PROJECT_ID, SESSION_ID);
        const sessionHit = `${sessionRoot}/${TARGET}`;
        stubVfsRow({
            [VfsRoots.globalWorkplace()]: [],
            [`${sessionRoot}/notes`]: [{ path: sessionHit, kind: "file" }],
        });
        const routed = await new ChatLinkRouter().route({
            target: TARGET,
            projectId: PROJECT_ID,
            sessionId: SESSION_ID,
            levels: ["session", "project", "global"],
        });
        assert.ok(routed.ok);
        assert.deepEqual(routed.value, { kind: "preview", path: sessionHit });
    });

    it("只带 projectId 命中项目根：session 层因缺 sessionId 跳过，探测落到项目根", async () => {
        const projectRoot = VfsRoots.projectWorkplace(PROJECT_ID);
        const projectHit = `${projectRoot}/${TARGET}`;
        stubVfsRow({
            [VfsRoots.globalWorkplace()]: [],
            [`${projectRoot}/notes`]: [{ path: projectHit, kind: "file" }],
        });
        const routed = await new ChatLinkRouter().route({
            target: TARGET,
            projectId: PROJECT_ID,
            levels: ["session", "project", "global"],
        });
        assert.ok(routed.ok);
        assert.deepEqual(routed.value, { kind: "preview", path: projectHit });
    });

    it("各层都落空（含父目录 list err 按不存在处理）：返回 not-found 与归一化目标", async () => {
        const sessionRoot = VfsRoots.sessionWorkplace(PROJECT_ID, SESSION_ID);
        stubVfsRow(
            // 会话层父目录不存在（list err）；项目层与全局层空列举。
            {},
            [`${sessionRoot}/notes`],
        );
        const routed = await new ChatLinkRouter().route({
            target: TARGET,
            projectId: PROJECT_ID,
            sessionId: SESSION_ID,
            levels: ["session", "project", "global"],
        });
        assert.ok(routed.ok);
        assert.deepEqual(routed.value, { kind: "not-found", path: `/${TARGET}` });
    });
});

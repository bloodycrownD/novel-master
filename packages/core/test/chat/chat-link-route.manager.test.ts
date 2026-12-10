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
import {  Result  } from "../../src/api/common/errors/either.js";
import {  AppError  } from "../../src/api/common/errors/app-error.js";
import type { VfsService } from "../../src/internal/domain/model/vfs/vfs-service.js";
import type { VfsListEntry } from "../../src/api/model/vfs/vfs-list-entry.js";

/** href 原文（resolve 输入）；resolve 归一化产物带前导 `/`（Path.normalize 既定行为）。 */
const TARGET = "notes/a.md";
const PROJECT_ID = "p-1";
const SESSION_ID = "s-1";

/** 假树服务：按父目录给条目（missingDirs 模拟父目录不存在的 list err 分支）。 */
function stubVfs(entriesByDir: Readonly<Record<string, readonly VfsListEntry[]>>, missingDirs: readonly string[] = []): VfsService {
    return {
        list: async (dir: string) => (missingDirs.includes(dir)
            ? Result.err(new AppError("VFS_NOT_FOUND", { detail: dir }))
            : Result.ok([...(entriesByDir[dir] ?? [])])),
    } as unknown as VfsService;
}

describe("R9 链接路由编排（ChatLinkRouter.route）", () => {
    it("带 sessionId 命中会话根：返回会话根 join 目标的树内绝对路径", async () => {
        const sessionRoot = VfsRoots.sessionWorkplace(PROJECT_ID, SESSION_ID);
        const sessionHit = `${sessionRoot}/${TARGET}`;
        const router = new ChatLinkRouter(() => stubVfs({
            [VfsRoots.globalWorkplace()]: [],
            [`${sessionRoot}/notes`]: [{ path: sessionHit, kind: "file", relativePath: "a.md" }],
        }));
        const routed = await router.route({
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
        const router = new ChatLinkRouter(() => stubVfs({
            [VfsRoots.globalWorkplace()]: [],
            [`${projectRoot}/notes`]: [{ path: projectHit, kind: "file", relativePath: "a.md" }],
        }));
        const routed = await router.route({
            target: TARGET,
            projectId: PROJECT_ID,
            levels: ["session", "project", "global"],
        });
        assert.ok(routed.ok);
        assert.deepEqual(routed.value, { kind: "preview", path: projectHit });
    });

    it("各层都落空（含父目录 list err 按不存在处理）：返回 not-found 与归一化目标", async () => {
        const sessionRoot = VfsRoots.sessionWorkplace(PROJECT_ID, SESSION_ID);
        const projectRoot = VfsRoots.projectWorkplace(PROJECT_ID);
        const router = new ChatLinkRouter(() => stubVfs(
            // 会话层父目录不存在（list err）；项目层与全局层空列举。
            {},
            [`${sessionRoot}/notes`],
        ));
        const routed = await router.route({
            target: TARGET,
            projectId: PROJECT_ID,
            sessionId: SESSION_ID,
            levels: ["session", "project", "global"],
        });
        assert.ok(routed.ok);
        assert.deepEqual(routed.value, { kind: "not-found", path: `/${TARGET}` });
    });
});

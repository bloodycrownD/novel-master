/**
 * SESSIONS_PUSH_TEMPLATE handler（workspace-push spec T-WP6）：
 * - 成功：调 rt.templateService.pushSessionTemplate(sessionId)，随后按 changedDirs
 *   notify 项目 workplace 子树刷新，payload 必须是
 *   `{changedDirs:['/projects/{pid}/workplace']}`（统一路径模型载荷；
 *   projectId 经会话查询取得，不改 Request 形状）。
 * - 失败：pushTemplate 抛错时返回 IpcResult error 且不 notify。
 *
 * runtime mock 走 module hook（与 usage-stats-ipc.test.ts 同范式）：
 * desktop-runtime-singleton 重定向到 stub，从 globalThis 取 runtime。
 * notify 断言在真实 forward-workspace-mutated 上注册 fake webContents。
 */
import assert from "node:assert/strict";
import { register } from "node:module";
import { after, beforeEach, describe, it, mock } from "node:test";

import { IPC_CHANNELS } from "../../shared/ipc-types.js";

// runtime mock 的接缝：stub（sessions-push-runtime-stub.mjs）从 globalThis 取，测试在用例前设置。
declare global {
    var __sessionsPushTestRuntime: {
        templateService: { pushSessionTemplate: unknown };
        sessions: { queryById: unknown };
    } | undefined;
}

register(new URL("./sessions-push-runtime-hook.mjs", import.meta.url));
const { Sessions } = await import(
    "../../src/main/ipc/handlers/sessions.js"
);
const { WorkspaceMutatedForwarder } =
    await import("../../src/main/ipc/forward-workspace-mutated.js");

/** fake webContents：捕获 send 的 channel + payload。 */
const sentMessages: { channel: string; payload: unknown }[] = [];
const fakeWebContents = {
    send: (channel: string, payload: unknown) => {
        sentMessages.push({ channel, payload });
    },
};

WorkspaceMutatedForwarder.setTarget(() => fakeWebContents);
after(() => {
    WorkspaceMutatedForwarder.setTarget(() => undefined);
});

// pushTemplate 同走 Result（handler 侧 `!ok` 即 throw），桩返回 ok wire。
const pushTemplate = mock.fn(async () => ({
    ok: true as const,
    value: undefined,
}));
// sessions.queryById 走 Result（handler 侧 `!ok` / value==null 即转 error）。
const getSession = mock.fn(async (id: string) => ({
    ok: true as const,
    value: {
        id,
        projectId: "p-1",
        title: null,
        parentSessionId: null,
        createdAtMs: 0,
        updatedAtMs: 0,
    },
}));

beforeEach(() => {
    pushTemplate.mock.resetCalls();
    getSession.mock.resetCalls();
    sentMessages.length = 0;
});

describe("handleSessionsPushTemplate（T-WP6）", () => {
    it("成功：调 pushTemplate 并按 changedDirs notify 项目 workplace 子树", async () => {
        globalThis.__sessionsPushTestRuntime = {
            templateService: { pushSessionTemplate: pushTemplate },
            sessions: { queryById: getSession },
        };

        const result = await Sessions.pushTemplate({ sessionId: "s-1" });

        assert.equal(result.ok, true);
        assert.equal(pushTemplate.mock.callCount(), 1);
        assert.deepEqual(pushTemplate.mock.calls[0]?.arguments, ["s-1"]);
        // projectId 经会话查询取得（不改 Request 形状）
        assert.equal(getSession.mock.callCount(), 1);
        // notify payload：changedDirs = 项目 workplace 子树根（统一路径模型载荷）
        assert.equal(sentMessages.length, 1);
        assert.equal(sentMessages[0]?.channel, IPC_CHANNELS.WORKSPACE_MUTATED);
        assert.deepEqual(sentMessages[0]?.payload, {
            changedDirs: ["/projects/p-1/workplace"],
        });
    });

    it("失败：pushTemplate 抛错返回 error 且不 notify", async () => {
        pushTemplate.mock.mockImplementation(async () => {
            throw new Error("push failed");
        });
        globalThis.__sessionsPushTestRuntime = {
            templateService: { pushSessionTemplate: pushTemplate },
            sessions: { queryById: getSession },
        };

        const result = await Sessions.pushTemplate({ sessionId: "s-1" });

        assert.equal(result.ok, false);
        // 失败不 notify：send 零次
        assert.equal(sentMessages.length, 0);
        pushTemplate.mock.mockImplementation(async () => ({ ok: true as const, value: undefined }));
    });
});

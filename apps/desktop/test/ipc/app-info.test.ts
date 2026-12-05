import assert from "node:assert/strict";
import { after, describe, it, mock } from "node:test";
import { Result } from "@novel-master/core/errors";
import { AppInfo } from "../../src/main/ipc/handlers/app-info.js";

const sampleUpdateData = {
    localVersion: "1.2.3",
    remoteVersion: "2.0.0",
    tagName: "v2.0.0",
    releaseUrl:
        "https://github.com/bloodycrownD/novel-master/releases/tag/v2.0.0",
    releaseNotesExcerpt: "Release notes",
    status: "update-available" as const,
};

// seam 契约是 (url: string) => Promise<void>：声明形参让 mock.calls 的 arguments 元组带 url 供断言。
const mockOpenExternal = mock.fn(async (_url: string) => {});

after(() => {
    AppInfo.__setSeamsForTests(null);
});

describe("app-info ipc handlers", () => {
    it("handleAppGetInfo returns version, platform, and name", async () => {
        AppInfo.__setSeamsForTests({
            getVersion: () => "1.2.3",
            getName: () => "Novel Master",
            getPlatform: () => "win32",
        });

        const result = await AppInfo.getInfo();
        assert.equal(result.ok, true);
        if (!result.ok) {
            return;
        }
        assert.equal(result.data.version, "1.2.3");
        assert.equal(result.data.platform, "win32");
        assert.equal(result.data.name, "Novel Master");
    });

    it("handleAppCheckForUpdates returns update-check DTO on success", async () => {
        AppInfo.__setSeamsForTests({
            // 错误通道迁移六期：checkForUpdates 已知失败走 Result，seam 同步。
            runUpdateCheck: async () => Result.ok(sampleUpdateData),
        });

        const result = await AppInfo.checkForUpdates();
        assert.equal(result.ok, true);
        if (!result.ok) {
            return;
        }
        assert.equal(result.data.localVersion, "1.2.3");
        assert.equal(result.data.remoteVersion, "2.0.0");
        assert.equal(result.data.tagName, "v2.0.0");
        assert.match(result.data.releaseUrl, /releases\/tag\/v2.0.0/);
        assert.equal(result.data.releaseNotesExcerpt, "Release notes");
        assert.equal(result.data.status, "update-available");
    });

    it("handleAppCheckForUpdates maps service errors to ipc error payload", async () => {
        AppInfo.__setSeamsForTests({
            runUpdateCheck: async () => {
                throw new Error("Network unavailable");
            },
        });

        const result = await AppInfo.checkForUpdates();
        assert.equal(result.ok, false);
        if (result.ok) {
            return;
        }
        // 错误通道迁移三期：未知 Error 统一落 INFRA_UNEXPECTED_ERROR（name 不进 code）。
        assert.equal(result.error.code, "INFRA_UNEXPECTED_ERROR");
        assert.equal(result.error.message, "Network unavailable");
    });

    it("handleAppOpenExternal rejects invalid URLs", async () => {
        const result = await AppInfo.openExternal({ url: "not-a-url" });
        assert.equal(result.ok, false);
        if (result.ok) {
            return;
        }
        assert.equal(result.error.code, "IPC_INVALID_URL");
        assert.equal(result.error.message, "无效的链接");
    });

    it("handleAppOpenExternal opens valid https URLs", async () => {
        mockOpenExternal.mock.resetCalls();
        AppInfo.__setSeamsForTests({
            openExternal: mockOpenExternal,
        });

        const url = "https://github.com/bloodycrownD/novel-master/releases";
        const result = await AppInfo.openExternal({ url });
        assert.equal(result.ok, true);
        assert.equal(mockOpenExternal.mock.callCount(), 1);
        assert.equal(mockOpenExternal.mock.calls[0]?.arguments[0], url);
    });
});

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { PREF_KEY_VFS_VERSION_RETENTION_LIMIT, VFS_VERSION_RETENTION_DEFAULT } from "@novel-master/core/preferences";
import { Preferences } from "../src/main/ipc/handlers/preferences.js";
import { DesktopRuntimeSingleton } from "../src/main/runtime/desktop-runtime-singleton.js";
import {
    setupDesktopDbTestEnv,
    teardownDesktopDbTestEnv,
} from "./desktop-db-test-env.js";

// subagent-stream-toggle Step 4（T-D1）：直调 IPC handler，验证
// chat.subagentStream 偏好经 desktop runtime 的 get/set/reset 全链可用。
describe("preferences IPC handlers — subagentStream（T-D1）", () => {
    let tempDir: string;

    before(async () => {
        ({ tempDir } = await setupDesktopDbTestEnv("nm-prefs-subagent-"));
    });

    after(async () => {
        await teardownDesktopDbTestEnv(tempDir);
    });

    it("get 默认 true（未 set 过键）", async () => {
        const got = await Preferences.get("subagentStream");
        assert.equal(got.ok, true);
        if (!got.ok) {
            return;
        }
        assert.equal(got.data, true);
    });

    it("set false 后回读 false", async () => {
        const set = await Preferences.set("subagentStream", false);
        assert.equal(set.ok, true);
        if (!set.ok) {
            return;
        }
        assert.equal(set.data, undefined);

        const got = await Preferences.get("subagentStream");
        assert.equal(got.ok, true);
        if (!got.ok) {
            return;
        }
        assert.equal(got.data, false);
    });

    it("reset 后恢复默认 true（依赖上一用例已 set false）", async () => {
        // 直接经共享 runtime 调 core 的 reset（IPC 五件套不含 reset 通道）。
        const rtR = await DesktopRuntimeSingleton.get();
        if (!rtR.ok) throw rtR.error;
        const rt = rtR.value;
        await rt.preferences.resetSubagentStreamEnabled();

        const got = await Preferences.get("subagentStream");
        assert.equal(got.ok, true);
        if (!got.ok) {
            return;
        }
        assert.equal(got.data, true);
    });
});

// vfs-unified-path-rework Step 17（变更点 41 / T-GC2 设置入口）：数字槽
// get/set 直调 IPC handler，验证 vfs.versionRetentionLimit 经 desktop runtime
// 全链可用；非法值回落默认 20 的读取口径与 core VfsVersionRetention.parse 一致。
describe("preferences IPC handlers — vfsVersionRetentionLimit（Step 17）", () => {
    let tempDir: string;

    before(async () => {
        ({ tempDir } = await setupDesktopDbTestEnv("nm-prefs-retention-"));
    });

    after(async () => {
        await teardownDesktopDbTestEnv(tempDir);
    });

    it("get 默认 20（未 set 过键）", async () => {
        const got = await Preferences.getNumber("vfsVersionRetentionLimit");
        assert.equal(got.ok, true);
        if (!got.ok) {
            return;
        }
        assert.equal(got.data, VFS_VERSION_RETENTION_DEFAULT);
    });

    it("set 5 后回读 5（T-GC2「改设置生效」的入口链路）", async () => {
        const set = await Preferences.setNumber("vfsVersionRetentionLimit", 5);
        assert.equal(set.ok, true);
        if (!set.ok) {
            return;
        }

        const got = await Preferences.getNumber("vfsVersionRetentionLimit");
        assert.equal(got.ok, true);
        if (!got.ok) {
            return;
        }
        assert.equal(got.data, 5);
    });

    it("存储脏值时读侧回落默认 20（与 version-cleanup 同一 parse 口径）", async () => {
        const rtR = await DesktopRuntimeSingleton.get();
        if (!rtR.ok) throw rtR.error;
        // 绕过 UI 直接写脏值（模拟历史脏数据 / 手改库），读侧必须回落而不是透传。
        await rtR.value.preferences.setPreference(PREF_KEY_VFS_VERSION_RETENTION_LIMIT, "abc");

        const got = await Preferences.getNumber("vfsVersionRetentionLimit");
        assert.equal(got.ok, true);
        if (!got.ok) {
            return;
        }
        assert.equal(got.data, VFS_VERSION_RETENTION_DEFAULT);

        // 清理脏值，不污染同 env 的其他用例。
        await rtR.value.preferences.setPreference(PREF_KEY_VFS_VERSION_RETENTION_LIMIT, String(VFS_VERSION_RETENTION_DEFAULT));
    });
});

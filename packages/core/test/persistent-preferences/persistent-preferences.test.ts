import {  AppErrorOps  } from "../../src/api/common/errors/app-error.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  createKkvService  } from "../../src/api/factory/kkv/create-kkv-service.js";
import {  PREF_KEY_VFS_VERSION_RETENTION_LIMIT, VFS_VERSION_RETENTION_DEFAULT, VfsVersionRetention  } from "@/api/model/persistent-preferences/preference-keys.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";



novelMasterTestFixture();

describe("PersistentPreferences", () => {
    it("throws PreferencesError on invalid stored boolean", async () => {
        const ctx = getNovelMasterTestContext();
        const kkv = createKkvService(ctx.conn);
        await kkv.set("nm-preferences", "chat.llmStream", "not-a-bool");
        const r = await ctx.preferences.getLlmStreamEnabled();
        assert.ok(!r.ok, "无效存储布尔值应走 Err 通道");
        if (!r.ok) assert.ok(AppErrorOps.is(r.error, "PREFERENCES_INVALID_VALUE"));
        // 清理：同库后续用例（v2 defaults）会读到该键，不能留脏值。
        // reset 已随死方法退役，清理改 set 反值（写回默认 true）。
        await ctx.preferences.setLlmStreamEnabled(true);
    });

    describe("v2 defaults (C1)", () => {
        it("llmStream defaults to true when unset", async () => {
            const ctx = getNovelMasterTestContext();
            const r = await ctx.preferences.getLlmStreamEnabled();
            assert.ok(r.ok, "读取偏好应成功");
            if (r.ok) assert.equal(r.value, true);
        });
    });

    // v2 reset (C3) 的用例已随 resetXxx 死方法删除（原「reset llmStream
    // restores default true」）：重置语义由 set 反值 + defaults 用例覆盖。

    describe("v2 round-trip", () => {
        it("llmStream boolean round-trip", async () => {
            const ctx = getNovelMasterTestContext();
            await ctx.preferences.setLlmStreamEnabled(false);
            const r = await ctx.preferences.getLlmStreamEnabled();
            assert.ok(r.ok, "读取偏好应成功");
            if (r.ok) assert.equal(r.value, false);
        });
    });

    describe("vfs.userVfsUnifiedToolTurn", () => {
        it("defaults to true when unset", async () => {
            const ctx = getNovelMasterTestContext();
            const r = await ctx.preferences.getUserVfsUnifiedToolTurn();
            assert.ok(r.ok, "读取偏好应成功");
            if (r.ok) assert.equal(r.value, true);
        });

        it("boolean round-trip", async () => {
            const ctx = getNovelMasterTestContext();
            await ctx.preferences.setUserVfsUnifiedToolTurn(false);
            const off = await ctx.preferences.getUserVfsUnifiedToolTurn();
            assert.ok(off.ok, "读取偏好应成功");
            if (off.ok) assert.equal(off.value, false);
            // reset 半段已随 resetUserVfsUnifiedToolTurn 死方法删除。
        });

        it("throws PreferencesError on invalid stored boolean", async () => {
            const ctx = getNovelMasterTestContext();
            const kkv = createKkvService(ctx.conn);
            await kkv.set("nm-preferences", "vfs.userVfsUnifiedToolTurn", "not-a-bool");
            const r = await ctx.preferences.getUserVfsUnifiedToolTurn();
            assert.ok(!r.ok, "无效存储布尔值应走 Err 通道");
            if (!r.ok) assert.ok(AppErrorOps.is(r.error, "PREFERENCES_INVALID_VALUE"));
        });
    });

    describe("chat.subagentStream", () => {
        it("T-P1: defaults to true when unset", async () => {
            const ctx = getNovelMasterTestContext();
            const r = await ctx.preferences.getSubagentStreamEnabled();
            assert.ok(r.ok, "读取偏好应成功");
            if (r.ok) assert.equal(r.value, true);
            // 清理改 set 反值（reset 已随死方法退役）。
            await ctx.preferences.setSubagentStreamEnabled(true);
        });

        it("T-P2: set/get round-trip（false 与 true 双向）", async () => {
            const ctx = getNovelMasterTestContext();
            await ctx.preferences.setSubagentStreamEnabled(false);
            const off = await ctx.preferences.getSubagentStreamEnabled();
            assert.ok(off.ok, "读取偏好应成功");
            if (off.ok) assert.equal(off.value, false);
            await ctx.preferences.setSubagentStreamEnabled(true);
            const on = await ctx.preferences.getSubagentStreamEnabled();
            assert.ok(on.ok, "读取偏好应成功");
            if (on.ok) assert.equal(on.value, true);
            // 清理改 set 反值（reset 已随死方法退役）。
            await ctx.preferences.setSubagentStreamEnabled(true);
        });

        // T-P3（reset restores default true）已随 resetSubagentStreamEnabled 死方法删除。

        it("T-P4: throws PreferencesError on invalid stored boolean", async () => {
            const ctx = getNovelMasterTestContext();
            const kkv = createKkvService(ctx.conn);
            await kkv.set("nm-preferences", "chat.subagentStream", "not-a-bool");
            const r = await ctx.preferences.getSubagentStreamEnabled();
            assert.ok(!r.ok, "无效存储布尔值应走 Err 通道");
            if (!r.ok) assert.ok(AppErrorOps.is(r.error, "PREFERENCES_INVALID_VALUE"));
            // 清理：同库共享一条 in-memory DB，不能留脏值；reset 已退役改 set 反值。
            await ctx.preferences.setSubagentStreamEnabled(true);
        });
    });

    describe("chat.thinkingContext", () => {
        it("defaults to false when unset", async () => {
            const ctx = getNovelMasterTestContext();
            const r = await ctx.preferences.getThinkingContextEnabled();
            assert.ok(r.ok, "读取偏好应成功");
            if (r.ok) assert.equal(r.value, false);
        });

        it("set true 后 get 为 true", async () => {
            const ctx = getNovelMasterTestContext();
            await ctx.preferences.setThinkingContextEnabled(true);
            const on = await ctx.preferences.getThinkingContextEnabled();
            assert.ok(on.ok, "读取偏好应成功");
            if (on.ok) assert.equal(on.value, true);
            // reset 半段已随 resetThinkingContextEnabled 死方法删除。
        });

        it("throws PreferencesError on invalid stored boolean", async () => {
            const ctx = getNovelMasterTestContext();
            const kkv = createKkvService(ctx.conn);
            await kkv.set("nm-preferences", "chat.thinkingContext", "not-a-bool");
            const r = await ctx.preferences.getThinkingContextEnabled();
            assert.ok(!r.ok, "无效存储布尔值应走 Err 通道");
            if (!r.ok) assert.ok(AppErrorOps.is(r.error, "PREFERENCES_INVALID_VALUE"));
        });
    });

    describe("vfs.versionRetentionLimit（Step 17 / 变更点 41：三端共用常量与读取口径）", () => {
        it("raw round-trip：setPreference 存字符串、getPreference 原样读回", async () => {
            const ctx = getNovelMasterTestContext();
            await ctx.preferences.setPreference(PREF_KEY_VFS_VERSION_RETENTION_LIMIT, "5");
            const raw = await ctx.preferences.getPreference(PREF_KEY_VFS_VERSION_RETENTION_LIMIT);
            assert.ok(raw.ok, "raw 读口应成功");
            if (raw.ok) assert.equal(raw.value, "5");
            await ctx.preferences.setPreference(PREF_KEY_VFS_VERSION_RETENTION_LIMIT, String(VFS_VERSION_RETENTION_DEFAULT));
        });

        it("VfsVersionRetention.parse：未设置/非法值回落默认 20，≥1 整数透传（T-GC2 改设置生效的读取口径锁）", () => {
            assert.equal(VfsVersionRetention.parse(undefined), VFS_VERSION_RETENTION_DEFAULT);
            assert.equal(VfsVersionRetention.parse("20"), 20);
            assert.equal(VfsVersionRetention.parse("1"), 1);
            assert.equal(VfsVersionRetention.parse("abc"), VFS_VERSION_RETENTION_DEFAULT);
            assert.equal(VfsVersionRetention.parse("0"), VFS_VERSION_RETENTION_DEFAULT);
            assert.equal(VfsVersionRetention.parse("-3"), VFS_VERSION_RETENTION_DEFAULT);
            // parseInt 截断小数——与 Step 7 version-cleanup 原实现行为一致，锁口径防三端漂移。
            assert.equal(VfsVersionRetention.parse("12.9"), 12);
        });
    });
});

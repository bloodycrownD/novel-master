import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { CoreServices } from "@novel-master/core/registry";
import { DesktopRuntimeSingleton } from "../src/main/runtime/desktop-runtime-singleton.js";
import { DesktopRuntimeFactory } from "../src/main/runtime/create-desktop-runtime.js";
import { DesktopSecretCipher } from "../src/main/runtime/desktop-secret-cipher.js";
import {
    setupDesktopDbTestEnv,
    teardownDesktopDbTestEnv,
} from "./desktop-db-test-env.js";

describe("createDesktopNovelMasterRuntime", () => {
    let tempDir: string;

    before(async () => {
        ({ tempDir } = await setupDesktopDbTestEnv("nm-desktop-runtime-"));
    });

    after(async () => {
        await teardownDesktopDbTestEnv(tempDir);
    });

    it("selects the platform secret cipher", () => {
        const cipher = DesktopSecretCipher.get();
        assert.ok(cipher.ok, "桌面三平台均受支持，不应失败");
        const expectedAlgo =
            process.platform === "darwin"
                ? "macos-keychain-aes-gcm-v2"
                : process.platform === "linux"
                  ? "linux-secret-service-aes-gcm-v2"
                  : "dpapi-v2";
        assert.equal(cipher.value?.algo, expectedAlgo);
    });

    it("bootstraps SQLite and supports project.create smoke", async () => {
        // 错误通道迁移七期后 runtime 工厂返回 Result，解包取实体。
        const runtimeR = await DesktopRuntimeFactory.create();
        if (!runtimeR.ok) throw runtimeR.error;
        const runtime = runtimeR.value;
        assert.ok(runtime.dbPath);
        // 错误通道迁移二期后 projects.create 走 Result，解包取实体。
        const created = await runtime.projects.create("Desktop test");
        if (!created.ok) throw created.error;
        const project = created.value;
        assert.ok(project.id);
        assert.equal(project.name, "Desktop test");
        await DesktopRuntimeSingleton.resetForTest();
    });

    it("round-trips secretManager insert/query through the platform secret cipher", async () => {
        const runtimeR = await DesktopRuntimeFactory.create();
        if (!runtimeR.ok) throw runtimeR.error;
        const secretManager = CoreServices.get("secretManager");
        const ref = "provider/desktop-test/apiKey";
        const value = "sk-desktop-round-trip";
        const inserted = await secretManager.insertByRef(ref, value);
        if (!inserted.ok) throw inserted.error;
        const found = await secretManager.queryByRef(ref);
        if (!found.ok) throw found.error;
        assert.equal(found.value, value);
        await DesktopRuntimeSingleton.resetForTest();
    });
});

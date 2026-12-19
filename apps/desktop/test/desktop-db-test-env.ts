import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Dpapi } from "@novel-master/sksp-windows";
import { DesktopSecretCipher } from "../src/main/runtime/desktop-secret-cipher.js";
import { DesktopRuntimeSingleton } from "../src/main/runtime/desktop-runtime-singleton.js";

type TestPassthroughCipher = { setTestPassthrough?: (enabled: boolean) => void };

/** 打开密钥加密零件的测试直通：Windows 走 DPAPI 静态开关，macOS/Linux 走加密零件实例的内存主密钥。 */
function setSecretCipherTestPassthrough(enabled: boolean): void {
    if (process.platform === "win32") {
        Dpapi.setTestPassthrough(enabled);
        return;
    }
    const cipher = DesktopSecretCipher.get();
    if (cipher.ok) {
        (cipher.value as unknown as TestPassthroughCipher).setTestPassthrough?.(enabled);
    }
}

export async function setupDesktopDbTestEnv(
    prefix: string,
): Promise<{ tempDir: string }> {
    setSecretCipherTestPassthrough(true);
    await DesktopRuntimeSingleton.resetForTest();
    const tempDir = await mkdtemp(join(tmpdir(), prefix));
    process.env.NOVEL_MASTER_DB = join(tempDir, "novel.db");
    return { tempDir };
}

export async function teardownDesktopDbTestEnv(tempDir: string): Promise<void> {
    await DesktopRuntimeSingleton.resetForTest();
    delete process.env.NOVEL_MASTER_DB;
    setSecretCipherTestPassthrough(false);
    await rm(tempDir, { recursive: true, force: true });
}

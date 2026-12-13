/**
 * Windows DPAPI encrypt/decrypt wrapper.
 *
 * @module dpapi
 */

import { SkspError } from "@novel-master/core/driver/sksp";

// nm-style 注记：namespace 内 testPassthrough 是跨调用保留的可变状态（setTestPassthrough 写、protect/unprotect 读），故按规矩落成 class；对调用方仍是同名值的静态成员访问。
export class Dpapi {
    /** DPAPI 旁路开关（模块内 holder，对象管理）：测试钩子状态。 */
    /** Test hook: bypass DPAPI (UTF-8 passthrough as "ciphertext"). @internal */
    private static testPassthrough = false;

    /** Enables passthrough mode for non-Windows unit tests. @internal */
    static setTestPassthrough(enabled: boolean): void {
        Dpapi.testPassthrough = enabled;
    }

    private static isWin32(): boolean {
        return process.platform === "win32";
    }

    /**
   * Protects UTF-8 plaintext with DPAPI (current user).
   * @throws SkspError ENCRYPT_FAILED on failure
   */
    static async protect(plain: string, ref: string): Promise<Uint8Array> {
        const data = Buffer.from(plain, "utf8");
        if (Dpapi.testPassthrough) {
            return new Uint8Array(data);
        }
        if (!Dpapi.isWin32()) {
            // nm-throw: keep — 跨包协议：SkspCryptoStrategy 契约为 throw 通道（接口在 core/sksp），非 Windows 场景按 sksp 协议抛 SkspError。
            throw new SkspError("ENCRYPT_FAILED", "DPAPI is only available on Windows", { ref },);
        }
        try {
            const { Dpapi, isPlatformSupported } = await import("@primno/dpapi");
            if (!isPlatformSupported) {
                // nm-throw: keep — 内部控制信号：DPAPI 能力探测失败由同函数 catch 统一转 SkspError 上行。
                throw new Error("DPAPI platform not supported");
            }
            return Dpapi.protectData(data, null, "CurrentUser");
        } catch (cause) {
            // nm-throw: keep — 跨包协议：SkspCryptoStrategy 契约为 throw 通道（接口在 core/sksp），catch 出口统一转 SkspError（ENCRYPT_FAILED）。
            throw new SkspError("ENCRYPT_FAILED", `DPAPI encrypt failed for ${ref}`, {
                ref,
                cause,
            });
        }
    }

    /**
   * Unprotects DPAPI ciphertext to UTF-8 string.
   * @throws SkspError DECRYPT_FAILED on failure
   */
    static async unprotect(ciphertext: Uint8Array, ref: string,): Promise<string> {
        if (Dpapi.testPassthrough) {
            return Buffer.from(ciphertext).toString("utf8");
        }
        if (!Dpapi.isWin32()) {
            // nm-throw: keep — 跨包协议：SkspCryptoStrategy 契约为 throw 通道（接口在 core/sksp），非 Windows 场景按 sksp 协议抛 SkspError。
            throw new SkspError("DECRYPT_FAILED", `DPAPI decrypt failed for ${ref} (not on Windows). Re-run: nm provider edit --apiKey`, { ref },);
        }
        try {
            const { Dpapi, isPlatformSupported } = await import("@primno/dpapi");
            if (!isPlatformSupported) {
                // nm-throw: keep — 内部控制信号：DPAPI 能力探测失败由同函数 catch 统一转 SkspError 上行。
                throw new Error("DPAPI platform not supported");
            }
            const out = Dpapi.unprotectData(Buffer.from(ciphertext), null, "CurrentUser");
            return Buffer.from(out).toString("utf8");
        } catch (cause) {
            // nm-throw: keep — 跨包协议：SkspCryptoStrategy 契约为 throw 通道（接口在 core/sksp），catch 出口统一转 SkspError（DECRYPT_FAILED）。
            throw new SkspError("DECRYPT_FAILED", `DPAPI decrypt failed for ${ref}. Re-run: nm provider edit --apiKey`, { ref, cause },);
        }
    }
}

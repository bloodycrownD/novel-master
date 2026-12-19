/**
 * Windows 系统自带的加密（DPAPI）：只有当前系统用户能解开。
 *
 * @module dpapi
 */

interface DpapiApi {
    isPlatformSupported: boolean;
    protectData(data: Uint8Array, entropy: null, scope: "CurrentUser"): Uint8Array;
    unprotectData(data: Uint8Array, entropy: null, scope: "CurrentUser"): Uint8Array;
}

export class Dpapi {
    /** 测试直通：不加密，明文原样当密文；给非 Windows 环境的单测用。 */
    private static testPassthrough = false;

    static setTestPassthrough(enabled: boolean): void {
        Dpapi.testPassthrough = enabled;
    }

    private static async api(): Promise<DpapiApi> {
        if (process.platform === "win32") {
            const api = (await import("@primno/dpapi")) as unknown as DpapiApi;
            if (!api.isPlatformSupported) {
                throw new Error("DPAPI platform not supported");
            }
            return api;
        }
        throw new Error("DPAPI is only available on Windows");
    }

    static async protect(plain: string): Promise<Uint8Array> {
        const data = Buffer.from(plain, "utf8");
        if (Dpapi.testPassthrough) {
            return new Uint8Array(data);
        }
        try {
            return (await Dpapi.api()).protectData(data, null, "CurrentUser");
        } catch (cause) {
            throw new Error("DPAPI encrypt failed", { cause });
        }
    }

    static async unprotect(ciphertext: Uint8Array): Promise<string> {
        if (Dpapi.testPassthrough) {
            return Buffer.from(ciphertext).toString("utf8");
        }
        try {
            return Buffer.from((await Dpapi.api()).unprotectData(Buffer.from(ciphertext), null, "CurrentUser")).toString("utf8");
        } catch (cause) {
            throw new Error("DPAPI decrypt failed", { cause });
        }
    }
}

/**
 * Windows 的密钥加密零件：用系统自带的 DPAPI，密文是它的输出做 base64。
 *
 * @module secret-cipher
 */

import type { SecretCipher } from "@novel-master/core/driver/secret-cipher";
import { Dpapi } from "./dpapi.js";

export class WindowsSecretCipher implements SecretCipher {
    readonly algo = "dpapi-v2";

    async encrypt(_ref: string, plain: string): Promise<string> {
        return Buffer.from(await Dpapi.protect(plain)).toString("base64");
    }

    async decrypt(_ref: string, ciphertext: string): Promise<string> {
        return Dpapi.unprotect(new Uint8Array(Buffer.from(ciphertext, "base64")));
    }

    /** 旧表的密文列直接就是 DPAPI 的输出字节，没有初始向量。 */
    async decryptLegacy(_ref: string, ciphertext: unknown): Promise<string | null> {
        if (!(ciphertext instanceof Uint8Array)) {
            return null;
        }
        try {
            return await Dpapi.unprotect(ciphertext);
        } catch {
            return null;
        }
    }
}

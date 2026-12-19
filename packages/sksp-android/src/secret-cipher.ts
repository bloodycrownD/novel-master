/**
 * 安卓的密钥加密零件：密钥由系统 Keystore 按密钥的名字各生成一把。
 * 原生模块给出的是两段 base64 文本（初始向量、密文），这里用「.」拼成一段存起来。
 *
 * @module secret-cipher
 */

import { Encoding } from "@novel-master/core/common";
import type { SecretCipher } from "@novel-master/core/driver/secret-cipher";
import { SkspNative } from "./native.js";

export class AndroidSecretCipher implements SecretCipher {
    readonly algo = "android-keystore-aes-gcm-v2";

    async encrypt(ref: string, plain: string): Promise<string> {
        const encrypted = await SkspNative.get().encrypt(ref, plain);
        return `${encrypted.iv}.${encrypted.ciphertext}`;
    }

    async decrypt(ref: string, ciphertext: string): Promise<string> {
        const separator = ciphertext.indexOf(".");
        if (separator < 0) {
            throw new Error(`ciphertext has no iv part for ${ref}`);
        }
        return SkspNative.get().decrypt(ref, ciphertext.slice(separator + 1), ciphertext.slice(0, separator));
    }

    /** 旧表的初始向量和密文分两列，都是 base64 文本。 */
    async decryptLegacy(ref: string, ciphertext: unknown, iv: unknown): Promise<string | null> {
        try {
            return iv == null ? null : await SkspNative.get().decrypt(ref, legacyBase64(ciphertext), legacyBase64(iv));
        } catch {
            return null;
        }
    }
}

/** 旧列的值：base64 文本，也可能被驱动读成字节数组。 */
function legacyBase64(value: unknown): string {
    return value instanceof Uint8Array ? Encoding.bytesToBase64(value) : String(value);
}

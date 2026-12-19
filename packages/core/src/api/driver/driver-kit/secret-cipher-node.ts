/**
 * 桌面上两个用钥匙串的平台的加密零件：macOS 钥匙串、Linux Secret Service。
 * 主密钥是 32 字节，第一次用的时候生成并存进系统钥匙串，之后每次从那里取。
 * 密文是一段文本：12 字节初始向量、加密结果、16 字节认证标签，依次拼起来再做 base64。
 *
 * 依赖 node:crypto，只能给桌面平台包用，不能进手机端的依赖包。
 *
 * @module api/driver/driver-kit/secret-cipher-node
 */

import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import type { SecretCipher } from "../secret-cipher.js";

/** 钥匙串里存主密钥的那一条：service 加用户名定位。 */
export interface KeyringEntry {
    getPassword(): string | null;
    setPassword(value: string): void;
}

export interface NodeAesGcmSecretCipherOptions {
    /** 写进 secret 表 algo 列的名字。 */
    readonly algo: string;
    readonly service: string;
    /** 出错信息里用的名字，如「Keychain」。 */
    readonly label: string;
    readonly displayName: string;
    /** 这个零件只在哪个平台上能用，取值同 process.platform。 */
    readonly platform: string;
    readonly open: (service: string, user: string) => Promise<KeyringEntry>;
}

/** 钥匙串里那一条的用户名。换了它等于换了主密钥，已存的密文就都解不开了。 */
const KEYRING_USER = "sksp-master-v1";
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;

export class NodeAesGcmSecretCipher implements SecretCipher {
    readonly algo: string;
    private readonly options: NodeAesGcmSecretCipherOptions;
    /** 测试直通：不碰系统钥匙串，用一把内存里的主密钥。 */
    private testMasterKey: Uint8Array | undefined;

    constructor(options: NodeAesGcmSecretCipherOptions) {
        this.options = options;
        this.algo = options.algo;
    }

    /** 测试用：在没有钥匙串的环境里改用一把内存里的主密钥。 */
    setTestPassthrough(enabled: boolean): void {
        if (enabled && this.testMasterKey == null) {
            this.testMasterKey = new Uint8Array(randomBytes(KEY_BYTES));
        }
    }

    async encrypt(ref: string, plain: string): Promise<string> {
        const key = await this.masterKey(ref);
        const iv = randomBytes(IV_BYTES);
        const cipher = createCipheriv("aes-256-gcm", key, iv);
        const encrypted = Buffer.concat([cipher.update(plain, "utf8"), cipher.final(), cipher.getAuthTag()]);
        return Buffer.concat([iv, encrypted]).toString("base64");
    }

    async decrypt(ref: string, ciphertext: string): Promise<string> {
        const key = await this.masterKey(ref);
        const sealed = Buffer.from(ciphertext, "base64");
        if (sealed.length >= IV_BYTES + TAG_BYTES) {
            const decipher = createDecipheriv("aes-256-gcm", key, sealed.subarray(0, IV_BYTES));
            decipher.setAuthTag(sealed.subarray(sealed.length - TAG_BYTES));
            return Buffer.concat([decipher.update(sealed.subarray(IV_BYTES, sealed.length - TAG_BYTES)), decipher.final()]).toString("utf8");
        }
        throw new Error(`ciphertext too short for ${ref}`);
    }

    /** 旧表把初始向量和密文分两列存；这里的密文字节后面跟着认证标签。 */
    async decryptLegacy(ref: string, ciphertext: unknown, iv: unknown): Promise<string | null> {
        const legacyIv = legacyBytes(iv);
        const sealed = legacyBytes(ciphertext);
        if (legacyIv == null || sealed == null || sealed.length < TAG_BYTES || legacyIv.length !== IV_BYTES) {
            return null;
        }
        try {
            const key = await this.masterKey(ref);
            const decipher = createDecipheriv("aes-256-gcm", key, legacyIv);
            decipher.setAuthTag(sealed.subarray(sealed.length - TAG_BYTES));
            return Buffer.concat([decipher.update(sealed.subarray(0, sealed.length - TAG_BYTES)), decipher.final()]).toString("utf8");
        } catch {
            return null;
        }
    }

    private async masterKey(ref: string): Promise<Buffer> {
        if (this.testMasterKey != null) {
            return Buffer.from(this.testMasterKey);
        }
        if (process.platform !== this.options.platform) {
            throw new Error(`${this.options.displayName} is only available on ${this.options.platform}（${ref}）`);
        }
        const entry = await this.options.open(this.options.service, KEYRING_USER);
        const existing = entry.getPassword();
        if (existing != null) {
            const key = Buffer.from(existing, "base64");
            if (key.length !== KEY_BYTES) {
                throw new Error(`${this.options.label} 里存的主密钥不是 ${KEY_BYTES} 字节，已存的密钥都解不开（${ref}）`);
            }
            return key;
        }
        const key = randomBytes(KEY_BYTES);
        entry.setPassword(key.toString("base64"));
        return key;
    }
}

/** 旧表的列是二进制；读出来是字节数组或二进制文本，其它形态当作读不到。 */
function legacyBytes(value: unknown): Buffer | null {
    if (value instanceof Uint8Array) {
        return Buffer.from(value);
    }
    if (typeof value === "string") {
        return Buffer.from(value, "binary");
    }
    return null;
}

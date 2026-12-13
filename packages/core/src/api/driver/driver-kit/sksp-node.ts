/**
 * SKSP Node 端共享实现（`@novel-master/core/driver/driver-kit/sksp-node`）：钥匙串主密钥
 * 工厂与 `sksp_secrets` 行列解码。只给 Node 平台包（sksp-linux / sksp-mac /
 * sksp-windows）用，不进手机包。
 *
 * **禁止**从 `@novel-master/core/driver/sksp` 再导出——本文件依赖 `node:crypto`
 * 与 Node 全局 `Buffer`，进了 React Native bundle 会解析失败：mobile 的 Metro
 * 只给 stream / buffer / fs 配了垫片（见 apps/mobile/metro.config.js 的
 * nodeBuiltinAliases），而 core 的既有约定是 RN 图里不引用 node:crypto。
 * `SkspRowBinary` 只用 Node 全局 `Buffer`（Metro 有 buffer 垫片）。
 *
 * 来源注（driver-system spec A.2/A.5）：SkspNodeFactory 自
 * internal/domain/manager/sksp/sksp-node-factory.manager.ts、SkspRowBinary 自
 * internal/domain/component/sksp/row-binary.ts 逐字搬入本文件；端口与错误类自
 * @/api/driver/sksp.js、Row 自 @/api/driver/tdbc.js 引；AesGcm 自
 * internal/domain/manager/sksp/aes-gcm.manager.ts 逐字搬入本目录 sksp-crypto.ts
 * （2026-12-14 收口时归位，A.4② internal/ 零平台调用）。
 *
 * @module api/driver/driver-kit/sksp-node
 */

import { createDecipheriv, randomBytes } from "node:crypto";
import type { Row } from "@/api/driver/tdbc.js";
import { SkspError, type SkspErrorCode, type SkspCryptoStrategy } from "@/api/driver/sksp.js";
import { AesGcm } from "./sksp-crypto.js";

/**
 * `sksp_secrets` 行的 ciphertext / iv 列解码：BLOB（Uint8Array）或 binary 文本。
 *
 * Android 的 base64 文本形态不走这里（见 sksp-android 的 decodeBlob）。
 */
export const SkspRowBinary = {
    /** ciphertext 列：BLOB 原样返回，binary 文本转字节。 */
    ciphertext: (row: Row): Uint8Array => {
        const raw = row.ciphertext;
        if (raw instanceof Uint8Array) {
            return raw;
        }
        if (typeof raw === "string") {
            return new Uint8Array(Buffer.from(raw, "binary"));
        }
        // nm-throw: keep — SKSP 的 SkspCryptoStrategy / SecretStore 端口是 Promise reject 契约（sksp-strategy.ts、secret-store.ts 签名都不是 Result），兄弟实现同口径；最终由桌面 provider IPC handler 的 catch 收口
        throw new SkspError("DB_ERROR", "Invalid ciphertext column type");
    },

    /** iv 列：null 视为缺 IV；BLOB 原样返回，binary 文本转字节。 */
    iv: (row: Row, ref: string): Uint8Array => {
        const raw = row.iv;
        if (raw == null) {
            // nm-throw: keep — SKSP 的 SkspCryptoStrategy / SecretStore 端口是 Promise reject 契约（sksp-strategy.ts、secret-store.ts 签名都不是 Result），兄弟实现同口径；最终由桌面 provider IPC handler 的 catch 收口
            throw new SkspError("DECRYPT_FAILED", `Missing IV for ${ref}`, { ref });
        }
        if (raw instanceof Uint8Array) {
            return raw;
        }
        if (typeof raw === "string") {
            return new Uint8Array(Buffer.from(raw, "binary"));
        }
        // nm-throw: keep — SKSP 的 SkspCryptoStrategy / SecretStore 端口是 Promise reject 契约（sksp-strategy.ts、secret-store.ts 签名都不是 Result），兄弟实现同口径；最终由桌面 provider IPC handler 的 catch 收口
        throw new SkspError("DB_ERROR", "Invalid iv column type");
    },
} as const;

const USER = "sksp-master-v1";
const MASTER_KEY_BYTES = 32;
/** ciphertext 尾部固定附加 16 字节 GCM tag（AES-256-GCM 存库格式，与 AesGcm.encrypt 的输出一致）。 */
const TAG_BYTES = 16;

/** 平台主密钥来源：按操作取 32 字节主密钥。 */
type MasterKeySource = (ref: string, operation: "encrypt" | "decrypt") => Promise<Uint8Array>;

interface AesGcmStrategyOptions {
    /** 对应 `sksp_secrets.algo` 列（各平台自有的版本标识）。 */
    readonly algo: string;
    readonly masterKey: MasterKeySource;
}

/** 平台钥匙串条目：只暴露主密钥流程用到的读写两件事。 */
interface KeyringEntry {
    getPassword(): string | null;
    setPassword(password: string): void;
}

/** 打开（或创建）指定 service/user 的钥匙串条目。 */
type KeyringEntryOpener = (service: string, user: string) => Promise<KeyringEntry>;

/** 平台差异注入。 */
interface KeyringMasterKeyOptions {
    /** 钥匙串 service 名（Linux `novel-master-linux` / macOS `novel-master`）。 */
    readonly service: string;
    /** 文案里的钥匙串名（`Secret Service` / `Keychain`）。 */
    readonly label: string;
    /** 平台不可用错误里的完整称谓。 */
    readonly displayName: string;
    /** `process.platform` 取值（`linux` / `darwin`）。 */
    readonly platform: string;
    readonly open: KeyringEntryOpener;
}

/** 主密钥读写句柄。 */
interface KeyringMasterKey {
    /** Returns the 32-byte application master key from the keychain, creating it on first use. @throws SkspError ENCRYPT_FAILED / DECRYPT_FAILED on failure */
    getOrCreate(ref: string, operation: "encrypt" | "decrypt"): Promise<Uint8Array>;
    /** Test hook: bypass the keychain with a fixed in-memory master key. @internal */
    setTestPassthrough(enabled: boolean): void;
}

/** SKSP Node 装配集合（原对象字面量补成静态类，对象装配「对象字面量补成类」口径，调用方零改动。不登记行：本文件依赖 node:crypto，进 core-rows 会把 Node 内建拖进手机端 Metro 依赖闭包；产物是驱动注册表的策略/主密钥对象，属驱动装配面）。 */
export class SkspNodeFactory {
    /** 拼装 AES-GCM 策略：取主密钥 → 加解密；ciphertext/iv 以 Uint8Array 存库。 */
    static createAesGcmStrategy({ algo, masterKey }: AesGcmStrategyOptions): SkspCryptoStrategy {
        return {
            algo,
            async encrypt(ref, plain) {
                const key = await masterKey(ref, "encrypt");
                return AesGcm.encrypt(plain, key, ref);
            },
            async decrypt(ref, row: Row) {
                const key = await masterKey(ref, "decrypt");
                // ciphertext/iv 列解码在 try 外求值：列损坏的 DB_ERROR 原样上行，不并进 DECRYPT_FAILED。
                const ciphertext = SkspRowBinary.ciphertext(row);
                const iv = SkspRowBinary.iv(row, ref);
                try {
                    const buf = Buffer.from(ciphertext);
                    if (buf.length < TAG_BYTES) {
                        // nm-throw: keep — SKSP 的 SkspCryptoStrategy / SecretStore 端口是 Promise reject 契约（sksp-strategy.ts、secret-store.ts 签名都不是 Result），兄弟实现同口径；最终由桌面 provider IPC handler 的 catch 收口
                        throw new Error("ciphertext too short");
                    }
                    const tag = buf.subarray(buf.length - TAG_BYTES);
                    const enc = buf.subarray(0, buf.length - TAG_BYTES);
                    const decipher = createDecipheriv("aes-256-gcm", key, iv);
                    decipher.setAuthTag(tag);
                    return Buffer.concat([decipher.update(enc), decipher.final()]).toString("utf8");
                } catch (cause) {
                    // nm-throw: keep — SKSP 的 SkspCryptoStrategy / SecretStore 端口是 Promise reject 契约（sksp-strategy.ts、secret-store.ts 签名都不是 Result），兄弟实现同口径；最终由桌面 provider IPC handler 的 catch 收口
                    throw new SkspError("DECRYPT_FAILED", `AES decrypt failed for ${ref}. Re-run: nm provider edit --apiKey`, { ref, cause });
                }
            },
        };
    }

    static createKeyringMasterKey({ service, label, displayName, platform, open }: KeyringMasterKeyOptions): KeyringMasterKey {
        let testPassthrough = false;
        let testMasterKey: Uint8Array | undefined;

        return {
            setTestPassthrough(enabled) {
                testPassthrough = enabled;
                if (enabled && !testMasterKey) {
                    testMasterKey = randomBytes(MASTER_KEY_BYTES);
                }
            },

            async getOrCreate(ref, operation) {
                if (testPassthrough) {
                    if (!testMasterKey) {
                        testMasterKey = randomBytes(MASTER_KEY_BYTES);
                    }
                    return testMasterKey;
                }
                if (process.platform !== platform) {
                    // nm-throw: keep — SKSP 的 SkspCryptoStrategy / SecretStore 端口是 Promise reject 契约（sksp-strategy.ts、secret-store.ts 签名都不是 Result），兄弟实现同口径；最终由桌面 provider IPC handler 的 catch 收口
                    throw new SkspError(operation === "encrypt" ? "ENCRYPT_FAILED" : "DECRYPT_FAILED", operation === "encrypt" ? `${displayName} is only available on ${platform}` : `${displayName} decrypt failed for ${ref} (not on ${platform}). Re-run: nm provider edit --apiKey`, { ref });
                }
                const code: SkspErrorCode = operation === "encrypt" ? "ENCRYPT_FAILED" : "DECRYPT_FAILED";
                try {
                    const entry = await open(service, USER);
                    const existing = entry.getPassword();
                    if (existing != null) {
                        const buf = Buffer.from(existing, "base64");
                        if (buf.length !== MASTER_KEY_BYTES) {
                            // nm-throw: keep — SKSP 的 SkspCryptoStrategy / SecretStore 端口是 Promise reject 契约（sksp-strategy.ts、secret-store.ts 签名都不是 Result），兄弟实现同口径；最终由桌面 provider IPC handler 的 catch 收口
                            throw new SkspError("DECRYPT_FAILED", `Invalid master key in ${label} for ${ref}. Re-run: nm provider edit --apiKey`, { ref });
                        }
                        return new Uint8Array(buf);
                    }
                    const key = randomBytes(MASTER_KEY_BYTES);
                    entry.setPassword(Buffer.from(key).toString("base64"));
                    return new Uint8Array(key);
                } catch (cause) {
                    if (cause instanceof SkspError) {
                        // nm-throw: keep — SKSP 的 SkspCryptoStrategy / SecretStore 端口是 Promise reject 契约（sksp-strategy.ts、secret-store.ts 签名都不是 Result），兄弟实现同口径；最终由桌面 provider IPC handler 的 catch 收口
                        throw cause;
                    }
                    // nm-throw: keep — SKSP 的 SkspCryptoStrategy / SecretStore 端口是 Promise reject 契约（sksp-strategy.ts、secret-store.ts 签名都不是 Result），兄弟实现同口径；最终由桌面 provider IPC handler 的 catch 收口
                    throw new SkspError(code, code === "ENCRYPT_FAILED" ? `${label} access failed for ${ref}` : `${label} access failed for ${ref}. Re-run: nm provider edit --apiKey`, { ref, cause });
                }
            },
        };
    }
}

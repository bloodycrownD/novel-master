/**
 * 密钥的加密零件端口。各平台靠系统能力加密（安卓 Keystore、Windows 系统加密、macOS 钥匙串、
 * Linux Secret Service），所以按平台各实现一个，启动时登记进 {@link SecretCipherRegistry}。
 * 零 node 依赖：这个文件会进手机端的依赖包。
 *
 * 加密失败、解密失败在这里按平台契约抛出，由密钥管理器收编成 Result。
 *
 * @module api/driver/secret-cipher
 */

import { createDriverRegistry } from "@/internal/infra/driver-registry.js";

/** 一个平台的加密零件：明文进、密文出，以及反过来。不知道密文存在哪。 */
export interface SecretCipher {
    /** 写进 secret 表 algo 列的名字，用来认出是不是自己加密的行。 */
    readonly algo: string;
    /** 加密；ref 参与派生密钥的平台会用到它。返回的密文是一段文本。 */
    encrypt(ref: string, plain: string): Promise<string>;
    /** 解开自己加密的密文。 */
    decrypt(ref: string, ciphertext: string): Promise<string>;
    /** 只给数据迁移用：解开旧表 sksp_secrets 那一对列里的密文；解不开返回 null。 */
    decryptLegacy(ref: string, ciphertext: unknown, iv: unknown): Promise<string | null>;
}

/** 平台登记项：按名字登记，取零件。零件只依赖系统能力，不依赖数据库连接。 */
export interface SecretCipherDriver {
    readonly name: string;
    createCipher(): SecretCipher;
}

/** 平台加密零件的登记表。 */
export const SecretCipherRegistry = createDriverRegistry<SecretCipherDriver>({ label: "SecretCipher" });

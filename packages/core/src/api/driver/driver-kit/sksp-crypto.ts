/**
 * AES-256-GCM 加密（Linux Secret Service / macOS Keychain 共用）。
 *
 * ciphertext 尾部固定附加 16 字节 GCM tag；iv 12 字节。
 * 解密随唯一调用点内联进 `driver-kit/sksp-node.ts`（2026-12-13 收口）。
 *
 * **禁止**从 `@novel-master/core/driver/sksp` 或任何会被手机端解析到的入口
 * 转出：依赖 `node:crypto`（RN bundle 无垫片，会解析失败），只经
 * `driver-kit/sksp-node.ts`（`@novel-master/core/driver/driver-kit/sksp-node`）
 * 暴露。
 *
 * 来源注（driver-system spec A.3 补行）：自
 * internal/domain/manager/sksp/aes-gcm.manager.ts 逐字搬入本目录
 * （2026-12-14 收口时归位 driver-kit，A.4② internal/ 零平台调用）。
 *
 * @module api/driver/driver-kit/sksp-crypto
 */

import { createCipheriv, randomBytes } from "node:crypto";
import { SkspError } from "@/api/driver/sksp.js";

const IV_BYTES = 12;

/** AES-256-GCM 加密（原对象字面量补成静态类，对象装配「对象字面量补成类」口径；无状态纯函数族，调用方零改动。不登记行：本文件依赖 node:crypto，进 core-rows 会把 Node 内建拖进手机端 Metro 依赖闭包。解密随唯一调用点内联进 driver-kit/sksp-node.ts）。 */
export class AesGcm {
    /** Encrypts UTF-8 plaintext with AES-256-GCM. @throws SkspError ENCRYPT_FAILED */
    static encrypt(plain: string, masterKey: Uint8Array, ref: string): { ciphertext: Uint8Array; iv: Uint8Array } {
        try {
            const iv = randomBytes(IV_BYTES);
            const cipher = createCipheriv("aes-256-gcm", masterKey, iv);
            const enc = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
            const tag = cipher.getAuthTag();
            return { ciphertext: new Uint8Array(Buffer.concat([enc, tag])), iv: new Uint8Array(iv) };
        } catch (cause) {
            // nm-throw: keep — SKSP 的 SkspCryptoStrategy / SecretStore 端口是 Promise reject 契约（sksp-strategy.ts、secret-store.ts 签名都不是 Result），兄弟实现同口径；最终由桌面 provider IPC handler 的 catch 收口
            throw new SkspError("ENCRYPT_FAILED", `AES encrypt failed for ${ref}`, { ref, cause });
        }
    }
}

/**
 * SKSP error types.
 *
 * SkspErrorCode / SkspError 已随端口直接写进 api/driver/sksp.ts（driver-system
 * spec A.1），本文件只留配套的轻量断言面，SkspError 改从端口出口引。
 *
 * @module domain/model/sksp/sksp-error
 */

import { SkspError } from "@/api/driver/sksp.js";

const MAX_REF_LENGTH = 512;

/**
 * SKSP secret ref 校验（与 {@link SkspError} 同文件的轻量断言面）。
 */
export const SkspRefAssert = {
    /** Validates opaque secret ref before DB / crypto operations. */
    validRef(ref: string): void {
        if (ref.length === 0 || ref.length > MAX_REF_LENGTH || ref.includes("\0")) {
            // nm-throw: keep — SKSP 的 SkspCryptoStrategy / SecretStore 端口是 Promise reject 契约（sksp-strategy.ts、secret-store.ts 签名都不是 Result），兄弟实现同口径；最终由桌面 provider IPC handler 的 catch 收口
            throw new SkspError("INVALID_REF", `Invalid secret ref: ${ref}`, { ref });
        }
    },
} as const;

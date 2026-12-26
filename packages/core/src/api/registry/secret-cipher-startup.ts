/**
 * 密钥加密零件的启动装配：应用在打开数据库之前调用，按平台从登记表里取出零件。
 * 平台包要先用各自的登记函数登记（安卓一个，桌面三个都登记，按平台名区分）。
 *
 * @module api/registry/secret-cipher-startup
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { type SecretCipher, SecretCipherRegistry } from "@/api/driver/secret-cipher.js";

/** 各运行环境对应的加密零件名，同平台包登记时用的名字。 */
function cipherNameOf(platform: string): string | null {
    if (platform === "win32") {
        return "windows";
    }
    if (platform === "darwin") {
        return "macos";
    }
    if (platform === "linux") {
        return "linux";
    }
    if (platform === "android") {
        return "android";
    }
    return null;
}

/** 按运行环境取本平台的密钥加密零件；不支持的环境返回错误。 */
export const SecretCipherStartup = {
    create(platform: string): Result<SecretCipher, AppError> {
        const name = cipherNameOf(platform);
        if (name == null) {
            return Result.err(new AppError("INFRA_UNSUPPORTED_PLATFORM", { platform, detail: `unsupported platform for secret cipher: ${platform}` }));
        }
        return Result.ok(SecretCipherRegistry.resolve(name).createCipher());
    },
} as const;

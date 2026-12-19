/**
 * 桌面端的密钥加密零件：三个桌面平台的零件都登记，按当前系统取用一个。
 * 每个进程只登记一次，要在打开数据库连接之前做。
 *
 * @module runtime/desktop-secret-cipher
 */
import type { AppError } from "@novel-master/core/common";
import { Result } from "@novel-master/core/common";
import type { SecretCipher } from "@novel-master/core/driver/secret-cipher";
import { SecretCipherStartup } from "@novel-master/core/registry";
import { MacCipherRegister } from "@novel-master/sksp-mac";
import { LinuxCipherRegister } from "@novel-master/sksp-linux";
import { WindowsCipherRegister } from "@novel-master/sksp-windows";

let cipher: SecretCipher | undefined;

export const DesktopSecretCipher = {
    /** 取本平台的密钥加密零件：第一次取的时候登记三个平台的零件；之后返回同一个。 */
    get: (): Result<SecretCipher, AppError> => {
        if (!cipher) {
            MacCipherRegister.register();
            LinuxCipherRegister.register();
            WindowsCipherRegister.register();
            const created = SecretCipherStartup.create(process.platform);
            if (!created.ok) {
                return created;
            }
            cipher = created.value;
            return created;
        }
        return Result.ok(cipher);
    },
} as const;

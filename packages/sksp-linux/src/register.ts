/**
 * 登记 Linux 的密钥加密零件。
 *
 * @module register
 */

import { SecretCipherRegistry } from "@novel-master/core/driver/secret-cipher";
import { LinuxSecretCipher } from "./secret-cipher.js";

export const LinuxCipherRegister = {
    register: (): void => {
        SecretCipherRegistry.register({ name: "linux", createCipher: () => new LinuxSecretCipher() });
    },
} as const;

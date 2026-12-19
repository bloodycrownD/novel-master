/**
 * 登记 macOS 的密钥加密零件。
 *
 * @module register
 */

import { SecretCipherRegistry } from "@novel-master/core/driver/secret-cipher";
import { MacSecretCipher } from "./secret-cipher.js";

export const MacCipherRegister = {
    register: (): void => {
        SecretCipherRegistry.register({ name: "macos", createCipher: () => new MacSecretCipher() });
    },
} as const;

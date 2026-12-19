/**
 * 登记 Windows 的密钥加密零件。
 *
 * @module register
 */

import { SecretCipherRegistry } from "@novel-master/core/driver/secret-cipher";
import { WindowsSecretCipher } from "./secret-cipher.js";

export const WindowsCipherRegister = {
    register: (): void => {
        SecretCipherRegistry.register({ name: "windows", createCipher: () => new WindowsSecretCipher() });
    },
} as const;

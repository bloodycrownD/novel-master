/**
 * 登记安卓的密钥加密零件。
 *
 * @module register
 */

import { SecretCipherRegistry } from "@novel-master/core/driver/secret-cipher";
import { AndroidSecretCipher } from "./secret-cipher.js";

export const AndroidCipherRegister = {
    register: (): void => {
        SecretCipherRegistry.register({ name: "android", createCipher: () => new AndroidSecretCipher() });
    },
} as const;

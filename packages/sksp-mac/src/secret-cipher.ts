/**
 * macOS 的密钥加密零件：主密钥存在系统钥匙串里，加密用 AES-256-GCM。
 *
 * @module secret-cipher
 */

import { NodeAesGcmSecretCipher } from "@novel-master/core/driver/driver-kit/secret-cipher-node";

export class MacSecretCipher extends NodeAesGcmSecretCipher {
    constructor() {
        super({
            algo: "macos-keychain-aes-gcm-v2",
            service: "novel-master",
            label: "Keychain",
            displayName: "macOS Keychain",
            platform: "darwin",
            open: async (service: string, user: string) => {
                const { Entry } = await import("@napi-rs/keyring");
                return new Entry(service, user);
            },
        });
    }
}

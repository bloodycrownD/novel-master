/**
 * Linux 的密钥加密零件：主密钥存在系统 Secret Service 里，加密用 AES-256-GCM。
 *
 * @module secret-cipher
 */

import { NodeAesGcmSecretCipher } from "@novel-master/core/driver/driver-kit/secret-cipher-node";

export class LinuxSecretCipher extends NodeAesGcmSecretCipher {
    constructor() {
        super({
            algo: "linux-secret-service-aes-gcm-v2",
            service: "novel-master-linux",
            label: "Secret Service",
            displayName: "Linux Secret Service (GNOME Keyring / KWallet)",
            platform: "linux",
            open: async (service: string, user: string) => {
                const { Entry } = await import("@napi-rs/keyring");
                return new Entry(service, user);
            },
        });
    }
}

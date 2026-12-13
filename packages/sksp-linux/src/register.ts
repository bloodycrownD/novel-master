/**
 * Registers the Linux SKSP driver.
 *
 * @module register
 */

import type { TdbcConnection } from "@novel-master/core/driver/tdbc";
import { SkspRegistry } from "@novel-master/core/driver/sksp";
import { LinuxSecretStore } from "./sqlite-secret-store.js";

// nm-style 注记：文件名 register 太泛，按成员主体起名（SkspLinuxRegister）。
/** Registers `linux` SKSP driver (Secret Service + AES-GCM + SQLite). */
export const SkspLinuxRegister = {
    register: (): void => {
        SkspRegistry.register({
            name: "linux",
            createStore: (conn) => LinuxSecretStore.create(conn as TdbcConnection),
        });
    },
} as const;

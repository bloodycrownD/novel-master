/**
 * Test helper: registers Node NMTP driver with optional custom assets root.
 *
 * @module register-for-tests
 */

import { TokenizerRegistry } from "@novel-master/core/driver/nmtp";
import { TokenizerNodeRegister } from "./register.js";

// nm-style 注记：文件名 register-for-tests 太泛，按成员主体起名（TokenizerNodeRegisterForTests）。
export const TokenizerNodeRegisterForTests = {
    /** Registers the Node driver for tests; clears any prior drivers first. */
    registerForTests: (assetsRoot?: string): void => {
        TokenizerRegistry.clearForTests();
        TokenizerNodeRegister.register({ registry: TokenizerRegistry, ...(assetsRoot != null ? { assetsRoot } : {}) });
    },
} as const;

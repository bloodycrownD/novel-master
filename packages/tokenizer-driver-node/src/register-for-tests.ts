/**
 * Test helper: registers Node NMTP driver with optional custom assets root.
 *
 * @module register-for-tests
 */

import { TokenizerFamilyRegistry } from "@novel-master/core/driver/nmtp";
import { TokenizerNodeRegister } from "./register.js";

// nm-style 注记：文件名 register-for-tests 太泛，按成员主体起名（TokenizerNodeRegisterForTests）。
/** Registers the Node driver for tests; clears any prior drivers first. */
export namespace TokenizerNodeRegisterForTests {
    export function registerForTests(assetsRoot?: string): void {
        TokenizerFamilyRegistry.clearForTests();
        TokenizerNodeRegister.register(assetsRoot != null ? { assetsRoot } : undefined);
    }
}

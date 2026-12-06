/**
 * Node tokenizer driver for NMTP (CLI / Electron / Node tests).
 *
 * 对外只暴露装配入口（注册 + 资产 loader）；家族计数器实现经 core 契约
 * （TokenizerFamilyRegistry）分发，app 侧不直接 import 本包内部件。
 *
 * @module tokenizer-driver-node
 */

export {
    NodeTokenizerLoader,
    type TokenizerLoader,
} from "./node-tokenizer-loader.js";
export {
    TokenizerNodeRegister,
    NODE_DRIVER_NAME,
    type RegisterTokenizerNodeDriverOptions,
} from "./register.js";
export { TokenizerNodeRegisterForTests } from "./register-for-tests.js";

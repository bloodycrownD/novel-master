/**
 * React Native tokenizer driver for NMTP (Hermes + Android native bridge).
 *
 * 家族计数器经 `TokenizerRnRegister.register()` 注册进 core 的
 * `TokenizerFamilyRegistry`；本入口暴露注册口、Android 原生桥与编码表子路径。
 *
 * @module tokenizer-driver-rn
 */

export { TokenizerRnRegister } from "./register.js";
export {
    AndroidNativeBridge,
    type NativeCountRequest,
    type NativeCountResponse,
} from "./android-native-bridge.js";
export {
    Encoding,
    EncodingCache,
    type RnEncodingName,
    type RnTokenEncoding,
} from "./encoding.js";

/**
 * Types and helpers for Android {@code NovelMasterTokenizer} native module (M1).
 *
 * 取消链路（tokenizer-native-cancel）：本文件是 JS 侧取消能力的唯一宿主——
 * in-flight 登记表、`AndroidNativeBridge.cancelSessionCounts`、取消哨兵的抛出点
 * 全部在此。哨兵类型本体是 core 的 `TokenCountCancelledError`（类型归属 core，
 * 家族计数器实现与上层 catch 同一类型）；service / 测试从
 * `@novel-master/tokenizer-driver-rn/android-native-bridge` 子路径导入桥本体
 * （不拖整个驱动 + js-tiktoken 进模块图）。
 */
import { NativeModules, Platform } from "react-native";
import { TokenCountCancelledError } from "@novel-master/core/driver/nmtp";

export type NativeCountRequest = {
    serialized: string;
    family: string;
    /**
     * `vendorModelId` 槽**双语义**（token-count-perf-r2）：WEB/SP 家族传真实
     * vendor id（仅诊断信息）；`family === "tiktoken"` 时承载 JS 侧已解析的
     * **编码名**（`cl100k_base` / `o200k_base`），Kotlin
     * `TokenizerModule.encodingNameFor` 据此选词表——传其它值会让 Engine 抛
     * 异常、桥 catch 后落回 js 档。
     */
    vendorModelId: string;
    /**
     * 会话归属（由驱动层从 core params 透传）。与 `requestId` 同时在场时，
     * 桥内走可取消的新方法并登记 in-flight；否则走既有三参 `countPrompt`。
     */
    sessionId?: string;
    /** 驱动层生成的请求号（`${sessionId}:${seq}`），同时是 Kotlin 侧取消标记表的键。 */
    requestId?: string;
};

export type NativeCountResponse = {
    tokenCount: number;
    counterKind: string;
    estimated: boolean;
};

type NovelMasterTokenizerNative = {
    countPrompt: (serialized: string, family: string, vendorModelId: string) => Promise<NativeCountResponse>;
    /**
     * 可取消计数（Step 1 新增的独立方法，既有 `countPrompt` 签名逐字节不动——
     * RN 0.85 双路径对方法 arity 硬校验，加参会让新旧混态双向硬抛）。
     */
    countPromptCancelable: (serialized: string, family: string, vendorModelId: string, requestId: string) => Promise<NativeCountResponse>;
    /** 下发取消标记，fire-and-forget 无 Promise。 */
    cancelCount: (requestId: string) => void;
};

// 可选链是 Jest 工厂防御：部分测试 mock('react-native') 只给 Platform 不给
// NativeModules，本模块又被 chat-prompt-tokens.service 静态 import——顶层直读
// 会让这些套件 require 期整炸（merge 后小 CR P1）。真实运行时 NativeModules
// 恒在，可选链不改变其行为。
const nativeModule = NativeModules?.NovelMasterTokenizer as NovelMasterTokenizerNative | undefined;

/** Kotlin 侧取消 reject 的专属 code（区别于 `TOKENIZER_COUNT_FAILED`）。 */
const NATIVE_CANCELLED_CODE = "TOKENIZER_COUNT_CANCELLED";
/**
 * message 前缀兜底。bridgeless 下 `promise.reject(code, message)` 产出的 JS
 * Error 带 `code` 字段（可达）；但 reject 载荷形态随 RN 版本 / 封装层会有差异，
 * 所以再判一次 message 前缀做防御——以真机 reject 形态为准，两条判据任一命中即认取消。
 */
const NATIVE_CANCELLED_MESSAGE_PREFIX = "TOKENIZER_COUNT_CANCELLED";

export class AndroidNativeBridge {
    /**
     * in-flight 登记表（结构按 spec r4-P1 钉死）：
     * 主表按 requestId 登记，次级索引按 sessionId 聚合。
     * 同会话双轮并发（chip 精确轮 + 压缩预热轮）各自登记互不覆盖，
     * 取消按 sessionId 全量命中、注销按 requestId 精确删除（不误删同会话另一轮）。
     */
    private static readonly inFlightCounts = new Map<string, { sessionId: string }>();
    private static readonly inFlightCountsBySession = new Map<string, Set<string>>();

    /** True when the Android native tokenizer module is linked. */
    static isTokenizerAvailable(): boolean {
        return Platform.OS === "android" && typeof nativeModule?.countPrompt === "function";
    }

    private static isNativeCancelledError(error: unknown): boolean {
        if (typeof error !== "object" || error == null) {
            return typeof error === "string" && error.startsWith(NATIVE_CANCELLED_MESSAGE_PREFIX);
        }
        const code = (error as { code?: unknown }).code;
        if (typeof code === "string" && code === NATIVE_CANCELLED_CODE) {
            return true;
        }
        const message = (error as { message?: unknown }).message;
        return typeof message === "string" && message.startsWith(NATIVE_CANCELLED_MESSAGE_PREFIX);
    }

    /**
     * Count tokens via Kotlin bridge. Returns null when native is unavailable (iOS / tests).
     *
     * 二分口径：sessionId 与 requestId 均在场且原生侧可取消方法存在 → 四参新方法
     * （并在过桥调用**前**登记 in-flight）；否则走既有三参 `countPrompt`（= 现状，不可取消）。
     * 可取消方法**逐方法独立探测**（新 JS + 旧 APK 时为 false → 走既有三参 = 现状），
     * 刻意不并入 `isTokenizerAvailable`：并入会让旧 APK 整体退近似兜底，计数精度从
     * 家族精确掉 cl100k 近似——取消是优化项，不是可用性前提。
     */
    static async countPrompt(request: NativeCountRequest): Promise<NativeCountResponse | null> {
        if (!AndroidNativeBridge.isTokenizerAvailable() || nativeModule == null) {
            return null;
        }
        const sessionId = request.sessionId;
        const requestId = request.requestId;
        if (sessionId != null && requestId != null && typeof nativeModule.countPromptCancelable === "function") {
            // 登记点=过桥调用前：注销点在 finally（Kotlin 侧 cancelCount 之后才到达）
            AndroidNativeBridge.inFlightCounts.set(requestId, { sessionId });
            let sessionSet = AndroidNativeBridge.inFlightCountsBySession.get(sessionId);
            if (sessionSet == null) {
                sessionSet = new Set<string>();
                AndroidNativeBridge.inFlightCountsBySession.set(sessionId, sessionSet);
            }
            sessionSet.add(requestId);
            try {
                return await nativeModule.countPromptCancelable(request.serialized, request.family, request.vendorModelId, requestId);
            } catch (error) {
                if (AndroidNativeBridge.isNativeCancelledError(error)) {
                    // nm-throw: keep — RN 原生桥的失败通道是 reject（平台契约）的取消哨兵：取消不得落 JS 兜底重算（tokenizer-native-cancel），抛 core 哨兵 TokenCountCancelledError 上抛，由家族计数器实现放行、驱动入口的调用方（读口/服务层）接住
                    throw new TokenCountCancelledError();
                }
                return null;
            } finally {
                const entry = AndroidNativeBridge.inFlightCounts.get(requestId);
                if (entry != null) {
                    AndroidNativeBridge.inFlightCounts.delete(requestId);
                    const sessionSet = AndroidNativeBridge.inFlightCountsBySession.get(entry.sessionId);
                    if (sessionSet != null) {
                        sessionSet.delete(requestId);
                        if (sessionSet.size === 0) {
                            AndroidNativeBridge.inFlightCountsBySession.delete(entry.sessionId);
                        }
                    }
                }
            }
        }
        try {
            return await nativeModule.countPrompt(request.serialized, request.family, request.vendorModelId);
        } catch (error) {
            if (AndroidNativeBridge.isNativeCancelledError(error)) {
                // nm-throw: keep — 同上：RN 原生桥 reject 通道的取消哨兵，抛 core TokenCountCancelledError 上抛（取消不得落兜底），由家族计数器实现放行、驱动入口的调用方接住
                throw new TokenCountCancelledError();
            }
            return null;
        }
    }

    /**
     * 按会话下发取消指令：遍历次级索引逐个 `cancelCount(requestId)`。
     *
     * 只发指令、**不动登记表**——在途轮的生命周期一律由各自 `finally` 精确注销，
     * 外部清理踩掉 finally 会楔死估算档（本函数绝不碰表）。
     * sessionId 为 null/undefined、取消方法缺失、无在途记录时均为 no-op 不抛。
     */
    static cancelSessionCounts(sessionId: string | null | undefined): void {
        if (sessionId == null) {
            return;
        }
        // 取消指令方法同样逐方法独立探测（旧壳缺失即 no-op 不抛）。
        if (typeof nativeModule?.cancelCount !== "function") {
            return;
        }
        const requestIds = AndroidNativeBridge.inFlightCountsBySession.get(sessionId);
        if (requestIds == null) {
            return;
        }
        for (const requestId of requestIds) {
            try {
                nativeModule.cancelCount(requestId);
            } catch {
                // fire-and-forget：单条下发失败不阻断同会话其余轮次
            }
        }
    }
}

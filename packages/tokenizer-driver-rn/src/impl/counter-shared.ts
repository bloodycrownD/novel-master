/**
 * 家族计数器实现的共享计数件（rn 驱动）：过桥请求构造、[nm-tok-js] 探针与
 * 原生近似兜底。JS cl100k 近似兜底主体单源在 core（`ChunkCount.approximate`，
 * node / rn 两驱动共用；探针经其 stats 槽拿块总数与 miss 数）。
 *
 * 家族路由（native 还是 JS、失败退到哪一步）由各家族计数器自己决定；本文件
 * 只收实现同构的机械件。
 *
 * @module tokenizer-driver-rn/impl/counter-shared
 */
import { AndroidNativeBridge, type NativeCountRequest } from "../android-native-bridge.js";

/**
 * [nm-tok-js] 探针的每轮统计载体（token-count-perf-r2，cr2-B-01 局部对象化）：
 * 由 countText 每轮新建，同会话双轮并发（chip 精确轮 + 压缩预热轮）互不污染，
 * 收尾日志的 route/l2Hit 恒属本轮。与 Kotlin 侧 `Log.i("nm-tok", ...)` 同族：
 * 只记量（路径/L2 命中率），不落任何提示词内容；输出发生在计数完成之后，
 * 不污染被测时段。
 */
export interface ProbeStats {
    chunkTotal: number;
    chunkMisses: number;
    route: string;
}

// nm-style 注记：文件名 counter-shared.ts 主体是「计数共享件」，裸函数收进同主体
// object namespace（p24 顶层裸函数收口；const 对象形态与 core 各 namespace 一致）。
/**
 * 取消 requestId 的自增序号（模块级共享槽）。requestId 形态 `${sessionId}:${seq}`——
 * sessionId 段给归属信息源，seq 段保证同会话并发多轮各自唯一（chip 精确轮 +
 * 压缩预热轮同会话在途是 R6 已知形态，两轮的 requestId 不能撞）。
 *
 * **只在 `sessionId` 在场时消费**：requestId 非空是硬约束（bridgeless 桥对
 * String 参数传 null/undefined 硬抛，见 spec r2-P0），所以缺 sessionId 的轮
 * 连序号都不递增，保持「不可取消轮 = 现状三参」这条二分口径干净。
 */
const nativeRequestSeqSlot = { current: 0 };

/** 家族计数器实现的共享计数件（过桥请求 / 探针 / L2 / 近似兜底）。 */
export const CounterShared = {
    /** 每轮计数开一份局部探针。 */
    newProbe(): ProbeStats {
        return { chunkTotal: 0, chunkMisses: 0, route: "js" };
    },

    /**
     * [nm-tok-js] 探针输出口（merge 后小 CR 探针双门）：`__DEV__` 门内才落
     * console——性能调查已收口，release 不该往用户设备的 logcat 常驻写探针；
     * dev（Metro 调试链）与 jest（RN preset 下 `__DEV__` 为 true）照常输出。
     */
    probeLog(message: string): void {
        if (!__DEV__) {
            return;
        }
        console.info(message);
    },

    /**
     * native 档过桥请求：sessionId 与 requestId 同时在场才可能被桥判为可取消轮。
     * `vendorModelId` 槽**双语义**（token-count-perf-r2）：WEB/SP 家族传真实
     * vendor id（仅诊断）；gpt 档传 JS 已解析的编码名（cl100k_base / o200k_base），
     * Kotlin 侧 family=="tiktoken" 时据此选词表（TokenizerModule.encodingNameFor）。
     *
     * requestId 形态 `${sessionId}:${seq}`：sessionId 缺失时不出 requestId
     * （桥内判据 `requestId != null` 会让这一轮走旧三参 = 现状）。
     */
    buildNativeCountRequest({ serialized, family, vendorModelId, sessionId }: { serialized: string; family: string; vendorModelId: string; sessionId: string | undefined }): NativeCountRequest {
        if (sessionId == null) {
            return { serialized, family, vendorModelId };
        }
        nativeRequestSeqSlot.current += 1;
        return {
            serialized,
            family,
            vendorModelId,
            sessionId,
            requestId: `${sessionId}:${nativeRequestSeqSlot.current}`,
        };
    },

    /**
     * 兜底口径的原生路径（token-count-perf-r2 Part C）：cl100k 词表直编码整串。
     * 与 gpt 档不同——**不加 overhead**（兜底口径本就是裸文本近似，非 OpenAI 消息
     * 包装）、**口径恒 heuristic/estimated:true**（换的只是算力，不是口径）。
     * 原生不可用 / 失败（非取消）→ null 落回 JS 兜底（core `ChunkCount.approximate`，
     * 调用点把探针 route 标 `fallback`）。
     */
    async nativeHeuristicCount(serialized: string, sessionId: string | undefined, probe?: ProbeStats): Promise<number | null> {
        if (!AndroidNativeBridge.isTokenizerAvailable()) {
            return null;
        }
        const request = CounterShared.buildNativeCountRequest({
            serialized,
            family: "tiktoken",
            vendorModelId: "cl100k_base",
            sessionId,
        });
        const nativeResult = await AndroidNativeBridge.countPrompt(request);
        if (nativeResult == null) {
            return null;
        }
        if (probe != null) {
            probe.route = "native-heuristic";
        }
        return nativeResult.tokenCount;
    },
} as const;

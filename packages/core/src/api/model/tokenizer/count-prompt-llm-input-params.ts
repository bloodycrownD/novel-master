import type { AgentPromptLayout } from "@/api/model/prompt/agent-prompt-layout.js";
import type { PromptRenderContext } from "@/api/model/prompt/prompt-render-context.js";
import type { TokenizerOverride } from "@/api/model/tokenizer/tokenizer-override.js";
import type { LlmToolDefinition } from "@/api/model/llm/index.js";
import type { TokenizerRegistry } from "@/api/driver/nmtp.js";

export interface CountPromptLlmInputParams {
    readonly layout: AgentPromptLayout;
    readonly ctx: PromptRenderContext;
    readonly savedModelId: string;
    readonly registry: typeof TokenizerRegistry;
    readonly tokenizerOverride?: TokenizerOverride;
    /**
   * 上游装配语义旗标：true = 按 savedModelId 经 savedModel 仓储（`findById`，计数编排经取值
   * 属性现取）解析 vendor model id；缺省 false = 跳过解析、savedModelId 原样作 vendor 身份
   * （压缩评估路径既有口径——恒取仓储会改这些路径的 L1 scope 与家族路由，计数口径不许变）。
   */
    readonly resolveVendorModelId?: boolean;
    /**
   * 本次请求随提示词一起发出的 tools 定义（可选）。
   *
   * 本地计数把它折算进序列化串（{@link TokenCountTools.serialize}），与 API
   * 的 `promptTokens`（含 tools）口径可比。**压缩评估路径必须传**
   * （agent-runner 有现成 tools）；UI 读口路径拿不到 tools，缺省即不数。
   */
    readonly tools?: readonly LlmToolDefinition[];
    /**
   * 会话标识（可选，仅驱动取消链路消费）。
   *
   * 读口 `CurrentPromptTokens.resolve` 从自己的 `sessionId` 实参透传进来；
   * RN 驱动据此生成 `${sessionId}:${seq}` 形式的 requestId 并登记 in-flight，
   * 用户侧滑切走会话时才能精确取消在途的原生整串计数。
   *
   * **不进缓存语义**：L1/L2 的会话语义由读口层单独处理（驱动内部查缓存一律
   * 传空 sessionId），本字段只为取消归属存在。缺省即「不可取消轮」——
   * node 驱动忽略它，其余读口不传时行为与既有逐字节一致。
   */
    readonly sessionId?: string;
}

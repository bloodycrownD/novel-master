/**
 * 压缩评估入参：agent-turn 每步填好交给 CompactionConditionEvaluator 的数据形状。
 *
 *
 * @module domain/model/compaction-conditions/compaction-condition-trigger
 */

import type { LlmRequestContent } from "@/api/model/llm/index.js";
import type { Model } from "@/api/model/provider/model.js";

export interface CompactionEvaluationContext {
    /** 与展示共用的会话分桶键；runner 填入。 */
    readonly sessionId: string;
    /** 本 step 正在跑的模型（runner 填入）：占用读口按它取窗口、权重与账本基线。 */
    readonly model: Model;
    /**
     * 本 step 真正要发给服务商的请求内容（runner 填入）：评估先于压缩发生，压缩改的是后面的步，
     * 这一步照发。本地 token 计数把 tools 段一并计入，与 API 的 `promptTokens`（含 tools）口径可比。
     */
    readonly request: LlmRequestContent;
    /**
     * runner 本 step 开头读到的可见消息条数（SQL 层已按 `hidden = 0` 过滤）。
     * {@link VisibleFloorTrigger} 直接复用，不再发第二次全会话读。
     */
    readonly visibleMessageCount: number;
}

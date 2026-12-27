/**
 * Real prompt preview turns for desktop conversation tab（R6 一行转调壳）。
 *
 * 轮聚合（prompt-rounds）：返回按「模板段各占一轮 / 真用户输入开新轮 / 其余归
 * assistant 轮」聚合后的轮数组——预览九步链（resolveForProject → sessionPromptInput
 * → 技能预算 → 会话当前模型（queryBySession）→ previewThinkingContext → applyForLlm →
 * previewTurns）单源在核心 `PromptService.previewRealTurns`，本壳只保留 main 侧
 * 入口与 scope 形状。
 */
import { CoreServices } from "@novel-master/core/registry";

interface PromptPreviewScope {
    readonly projectId: string;
    readonly sessionId: string;
}

export const PromptPreviewService = {
    /**
   * Desktop preview adapter（R6）：失败沿用 core 的 `Result` 通道；预览固定不传
   * shouldBail，弃权分支不可达的断言随编排住核心管理器（nm-throw keep 语义随迁）。
   */
    buildRealTurnsAdapter(scope: PromptPreviewScope) {
        return CoreServices.get("promptService").previewRealTurns({ projectId: scope.projectId, sessionId: scope.sessionId });
    },
} as const;

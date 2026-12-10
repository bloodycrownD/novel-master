/**
 * 真实提示词预览服务的端口：agent prompts + structured turns。
 * RealPromptScreen（界面层）的唯一出口——界面不许触 runtime 与 core 服务
 * （守卫规则三）。实现住 `../impl/prompt-preview.service.ts`。
 */
import type {PromptPreviewTurn} from '@novel-master/core/model/prompt';
import type {Result, AppError} from '@novel-master/core/common';

/** 预览的定位域（项目 + 会话）。 */
export interface PromptPreviewScope {
    readonly projectId: string;
    readonly sessionId: string;
}

export interface PromptPreviewService {
    /**
     * 按「轮」聚合的真实提示词（R4）：模板段各占一轮、真用户输入开一轮、
     * 其余 assistant 文本/thinking/工具段归入同一 assistant 轮。轮摘要口径在
     * core 侧钉死，本地不再二次加工。
     * 失败沿 `Result.err` 接力（错误通道迁移四期），调用方屏幕收口 FormatError.format。
     *
     * nm-style: keep-public — RealPromptScreen（界面层）的唯一出口：界面不许触
     * runtime 与 core 服务（守卫规则三），内联进屏即破坏 mobile-boundary 分层。
     */
    buildRealTurns(scope: PromptPreviewScope): Promise<Result<readonly PromptPreviewTurn[], AppError>>;

    /** 工具入参 JSON 的格子预览（core PromptService.formatToolUsePreviewJson 逐字转调，PromptToolGroupCard 消费）。 */
    formatToolUsePreviewJson(inputJson: string): string;
}

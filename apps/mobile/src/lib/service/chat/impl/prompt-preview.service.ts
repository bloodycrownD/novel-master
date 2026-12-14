/**
 * 真实提示词预览（实现）：九步链编排（R6）已下沉核心
 * `PromptService.previewRealTurns`——budget/skillsIndex 与「预览不传
 * shouldBail 弃权不可达」的 AssertionError 分支随编排迁核心管理器，本地
 * `SKILL_TOOL_NAME` 常量随迁删除（spec §二 R6）。本类是 RealPromptScreen
 * 封口后的一行转调壳，经 promptRepository 仓储行取核心服务（spec §3.2 #3）。
 * 端口见 `../port/prompt-preview.port.ts`。
 */
import {type PromptPreviewTurn} from '@novel-master/core/model/prompt';
import {type Result, type AppError} from '@novel-master/core/common';
import {Container} from '@/lib/container';
import type {PromptPreviewService as PromptPreviewServicePort, PromptPreviewScope} from '../port/prompt-preview.port';

// nm-style: keep-public — 跨层唯一入口薄门面（§4.1）：RealPromptScreen（界面层）
// 不许触 runtime 与 core 服务（守卫规则三），登记行 promptPreview 对界面的唯一通道。
export class PromptPreviewService implements PromptPreviewServicePort {
    // core 提示词服务（登记行 promptRepository，R6 previewRealTurns 编排单源）：取值属性，调用时才查登记表。
    private get promptRepository() {
        return Container.get('promptRepository');
    }

    // nm-style: keep-public — 跨层唯一入口薄门面（§4.1）：RealPromptScreen 经登记行
    // promptPreview 触达的唯一通道（R6 缩壳后的一行转调），不按单点引用内联。
    async buildRealTurns(scope: PromptPreviewScope): Promise<Result<readonly PromptPreviewTurn[], AppError>> {
        return this.promptRepository.previewRealTurns({projectId: scope.projectId, sessionId: scope.sessionId});
    }

    /** 工具入参 JSON 的格子预览（core PromptService.formatToolUsePreviewJson 一行转调，PromptToolGroupCard 消费）。 */
    formatToolUsePreviewJson(inputJson: string): string {
        return this.promptRepository.formatToolUsePreviewJson(inputJson);
    }
}

/**
 * 真实提示词预览（实现）：九步链编排（R6）已下沉核心
 * `PromptService.previewRealTurns`——budget/skillsIndex 与「预览不传
 * shouldBail 弃权不可达」的 AssertionError 分支随编排迁核心管理器，本地
 * `SKILL_TOOL_NAME` 常量随迁删除（spec §二 R6）。本类是 RealPromptScreen
 * 封口后的一行转调壳，经 promptRepo 仓储行取核心服务（spec §3.2 #3）。
 * 端口见 `../port/prompt-preview.port.ts`。
 */
import {type PromptPreviewTurn} from '@novel-master/core/model/prompt';
import {type Result, type AppError} from '@novel-master/core/common';
import type {PromptService} from '@novel-master/core/service/prompt';
import type {PromptPreviewService as PromptPreviewServicePort, PromptPreviewScope} from '../port/prompt-preview.port';

/** PromptPreviewService 的声明式依赖（成员名 = 登记表条目名 promptRepo，spec §3.2 #3）。 */
export interface PromptPreviewServiceDeps {
    /** core 提示词服务的仓储行包装（R6 previewRealTurns 编排单源）。 */
    readonly promptRepo: PromptService;
}

// nm-style: keep-public — 跨层唯一入口薄门面（§4.1）：RealPromptScreen（界面层）
// 不许触 runtime 与 core 服务（守卫规则三），登记行 promptPreview 对界面的唯一通道。
export class PromptPreviewService implements PromptPreviewServicePort {
    constructor(private readonly deps: PromptPreviewServiceDeps) {}

    // nm-style: keep-public — 跨层唯一入口薄门面（§4.1）：RealPromptScreen 经登记行
    // promptPreview 触达的唯一通道（R6 缩壳后的一行转调），不按单点引用内联。
    async buildRealTurns(scope: PromptPreviewScope): Promise<Result<readonly PromptPreviewTurn[], AppError>> {
        return this.deps.promptRepo.previewRealTurns({projectId: scope.projectId, sessionId: scope.sessionId});
    }
}

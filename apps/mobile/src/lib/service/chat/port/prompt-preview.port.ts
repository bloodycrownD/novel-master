/**
 * 真实提示词预览服务的端口：agent prompts + structured turns。
 * RealPromptScreen（界面层）的唯一出口——界面不许触 runtime 与 core 服务
 * （守卫规则三）。实现住 `../impl/prompt-preview.service.ts`。
 */
import type {PromptPreviewTurn} from '@novel-master/core/model/prompt';
import type {Result, AppError} from '@novel-master/core/common';
import type {SessionRuntimeService} from '@novel-master/core/service/chat';
import type {AgentRegistryService} from '@novel-master/core/service/agent';
import type {PersistentState} from '@novel-master/core/service/persistent-state';
import type {PersistentPreferences} from '@novel-master/core/service/persistent-preferences';
import type {SkillService} from '@novel-master/core/service/skills';
import type {ProviderServiceBundle} from '@novel-master/core/factory';
import type {SessionPromptInputService} from './session-prompt-input.port';

/** createPromptPreview 的声明式依赖（成员名 = 登记表条目名，spec §2.2）；coreSkills 撞名条目的成员名照 core 端口。 */
export interface PromptPreviewServiceDeps {
    /** 两域技能服务惰性工厂：每次调用新建核心实例（与 runtime.skills() 一致）。 */
    readonly coreSkills: () => SkillService;
    readonly sessions: SessionRuntimeService;
    readonly preferences: PersistentPreferences;
    readonly savedModelRepo: ProviderServiceBundle['savedModelRepo'];
    readonly providerRepo: ProviderServiceBundle['providerRepo'];
    readonly state: PersistentState;
    readonly agentRegistry: AgentRegistryService;
    readonly sessionPromptInput: SessionPromptInputService;
}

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
   * 依赖由工厂注入（登记表懒解析，spec §3），调用方不再持 runtime。
   * 失败沿 `Result.err` 接力（错误通道迁移四期），调用方屏幕收口 FormatError.format。
   *
   * nm-style: keep-public — RealPromptScreen（界面层）的唯一出口：界面不许触
   * runtime 与 core 服务（守卫规则三），内联进屏即破坏 mobile-boundary 分层。
   */
    buildRealTurns(scope: PromptPreviewScope): Promise<Result<readonly PromptPreviewTurn[], AppError>>;
}

/**
 * 核心包登记表的装配集合类型（`CoreSet = CoreEntries ∪ CoreInternalRows ∪ CoreRows`）：条目由两端
 * 组装根 `install` 时给，行由 core-rows.ts 的行体在 `get` 时才造。行名与类型照
 * di 方案行表逐字一致（core-services.ts / index.ts 只认这里的名字）。本文件只有
 * 类型，不含运行时逻辑。
 *
 * @module api/registry/core-set.port
 */

import type { SimpleEventBus } from "@/api/common/events.js";
import type { AgentStreamRegistryPort } from "@/api/service/agent/port/agent-stream-registry.port.js";
import type { AgentTurnService } from "@/api/service/agent/port/agent-turn.port.js";
import type { AgentRegistryService } from "@/api/service/agent/port/agent-registry.port.js";
import type { MessageTranscriptEffectsService } from "@/api/service/chat/port/message-transcript-effects.port.js";
import type { UserVfsTurnService } from "@/api/service/chat/port/user-vfs-turn.port.js";
import type { MessageRuntimeService, SessionRuntimeService } from "@/api/service/chat/port/runtime-slice.port.js";
import type { ProjectService } from "@/api/service/chat/port/project.port.js";
import type { UsageStatsService } from "@/api/service/chat/port/usage-stats.port.js";
import type { CompactionConditionsService } from "@/api/service/compaction-conditions/port/conditions.service.port.js";
import type { CompactionRunService } from "@/api/service/compaction-conditions/port/compaction-run.port.js";
import type { KkvService } from "@/api/model/kkv/kkv.js";
import type { McpRuntimeSeams } from "@/api/model/mcp/mcp-runtime.js";
import type { ProviderServiceBundle } from "@/api/model/provider/provider-service-bundle.js";
import type { SessionFsServiceOptions } from "@/api/model/session/session-fs-options.js";
import type { VfsFileHistoryBound } from "@/api/model/vfs/vfs-file-history-bound.js";
import type { SkillService } from "@/api/service/skills/port/skill.port.js";
import type { DefaultWorkplaceService } from "@/api/service/workplace/impl/workplace.service.js";
import type { ModelRequestService } from "@/api/service/provider/port/model-request.port.js";
import type { ModelRetryPolicyService } from "@/api/service/provider/port/model-retry-policy.port.js";
import type { ProviderModelService } from "@/api/service/provider/port/provider-model.port.js";
import type { ProviderService } from "@/api/service/provider/port/provider.port.js";
import type { PersistentPreferences } from "@/api/service/persistent-preferences/port/persistent-preferences.port.js";
import type { PersistentStateService } from "@/api/service/persistent-state/port/persistent-state.port.js";
import type { MessageRollbackService, SessionFsService } from "@/api/service/session-fs/port/session-fs.port.js";
import type { SearchConfigService } from "@/api/service/search/port/search-config.port.js";
import type { SessionRunStateService } from "@/api/service/session-run-state/port/session-run-state.port.js";
import type { SmartSortRuleService } from "@/api/service/smart-sort-rule/port/smart-sort-rule.port.js";
import type { MessageCheckpointService } from "@/api/service/message-checkpoint/port/message-checkpoint.port.js";
import type { PromptUsageService } from "@/api/service/tokenizer/port/prompt-usage.port.js";
import type { VfsIoService } from "@/api/service/vfs/port/vfs-io.port.js";
import type { SessionKkvPort } from "@/internal/domain/repo/session-kkv/port/session-kkv.port.js";
import type { SecretStore } from "@/internal/domain/model/sksp/secret-store.js";
import type { VfsService } from "@/internal/domain/model/vfs/vfs-service.js";
import type { EnvSecretStoreLike } from "@/internal/domain/manager/sksp/sksp-factory.manager.js";
import type { McpRequestFn } from "@/internal/infra/mcp/ports/mcp-transport.port.js";
import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";

/** 条目（两端组装根 `install` 时给）：可选条目（标注 ?）没装时读作 undefined，由行体按有无选用；其余条目没装是装配错误。 */
export interface CoreEntries {
    readonly conn: TdbcConnection;
    readonly eventBus: SimpleEventBus;
    /** MCP 单请求预算（毫秒）→ 请求函数的适配构造（桌面传常函数、移动按预算选建原生 request）。 */
    readonly requestFnFor: (timeoutMs: number) => McpRequestFn;
    /** 消息列表行解析的片间让步；缺省 = repository 直通同步 map（与现状逐字节等价）。 */
    readonly yieldFn?: () => Promise<void>;
    /** 密钥库底层的平台库（SKSP driver createStore 产物）。 */
    readonly skspDb: SecretStore;
    /** 环境密钥库来源（可选）：桌面按 NM_SKSP_DISABLE_ENV 开关装，安卓恒不装。 */
    readonly skspEnv?: EnvSecretStoreLike;
    /** session-fs 回滚链装配项（两端原样传：桌面不装；手机生产装 {yieldFn}，开发版再加 probe）。 */
    readonly sessionFsOptions?: SessionFsServiceOptions;
    /** agentTurn 的两个可选依赖（可选）：桌面装 {secretStore, streamRegistry}，手机不装。 */
    readonly agentTurnExtras?: { readonly secretStore: SecretStore; readonly streamRegistry: AgentStreamRegistryPort };
}

/** 行（get 时才造、造过缓存）：行体见 core-rows.ts，一行一个对象，来源工厂见各行体上注。两端应用只能取到这里列出的行。 */
export interface CoreRows {
    readonly kkv: KkvService;
    readonly preferences: PersistentPreferences;
    readonly state: PersistentStateService;
    readonly smartSortRule: SmartSortRuleService;
    readonly searchConfig: SearchConfigService;
    /** 三服务共享同一组管理器，合为一行再拆（retryPolicy 来自 createRetryPolicy，同批并入包行）。 */
    readonly providerBundle: ProviderServiceBundle & { readonly retryPolicy: ModelRetryPolicyService };
    readonly providers: ProviderService;
    readonly providerModels: ProviderModelService;
    readonly modelRequests: ModelRequestService;
    readonly mcp: McpRuntimeSeams;
    readonly compactionConditions: CompactionConditionsService;
    readonly compactionRun: CompactionRunService;
    readonly agentRegistry: AgentRegistryService;
    readonly agentStreamRegistry: AgentStreamRegistryPort;
    /** 一代一套仓储与管理器；projects / sessions / messages / usageStats 四行是取值行。 */
    readonly chatBundle: {
        readonly projects: ProjectService;
        readonly sessions: SessionRuntimeService;
        readonly messages: MessageRuntimeService;
        readonly usageStats: UsageStatsService;
    };
    readonly agentTurn: AgentTurnService;
    readonly projects: ProjectService;
    readonly sessions: SessionRuntimeService;
    readonly messages: MessageRuntimeService;
    readonly usageStats: UsageStatsService;
    readonly messageTranscriptEffects: MessageTranscriptEffectsService;
    readonly userVfsTurn: UserVfsTurnService;
    readonly messageCheckpoint: MessageCheckpointService;
    readonly messageRollback: MessageRollbackService;
    readonly sessionFs: SessionFsService;
    readonly sessionRunState: SessionRunStateService;
    /** 现状每次现造：行缓存的是「造的函数」，两次调用返回不同实例（同 vfsIo 口径）。 */
    readonly vfs: () => VfsService;
    /** 现状每次现造：行缓存的是「造的函数」，两次调用返回不同实例。 */
    readonly vfsIo: () => VfsIoService;
    /** 文件历史绑定面：conn 由行体绑定，方法即 FileHistory 同一函数。 */
    readonly fileHistory: VfsFileHistoryBound;
    readonly skills: SkillService;
    /** 按根路径参数化，行缓存的是函数，每次调用现造。类型按产物写门面类：WorkplaceService 接口含 listDirRules / renderFileTree 两个只有管理器才有的成员，门面类有意不实现（与桌面契约字段同款）。 */
    readonly workplaceAt: (rootPath: string) => DefaultWorkplaceService;
    readonly promptUsage: PromptUsageService;
    /** 行体执行挂载，缓存保证一代只挂一次。 */
    readonly promptOrchestration: { readonly mounted: true };
    readonly secretStore: SecretStore;
}

/**
 * 内部行：只给核心包行表里的其他行用，应用取不到（CoreServices 的取件口不认这些名字，
 * 见 core-services.ts）。
 */
export interface CoreInternalRows {
    /** 内部会话键值服务（原内部函数 createSessionKkvService，仅被行体消费）。 */
    readonly sessionKkv: SessionKkvPort;
}

/** 装配集合：条目 ∪ 内部行 ∪ 行（两端条目行名两两不同，交叉合并即全集）。 */
export type CoreSet = CoreEntries & CoreInternalRows & CoreRows;

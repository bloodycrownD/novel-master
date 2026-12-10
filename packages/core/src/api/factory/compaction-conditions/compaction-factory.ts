/**
 * Compaction service factories.
 *
 * `createConditionsStore` 交付 `CompactionConditionsService`（§5.4：工厂只返回
 * 服务接口）；`createEvaluator` 撤公开成员（裁决 F：它返回的是管理器对象，
 * 评估组合装配收进 `DefaultCompactionConditionsService` 类内，跨域读口的
 * 具体接线（provider 上下文窗口 / token 用量）留在本工厂——api/service 跨域
 * 互引为零，factory 的装配边按账本放行）；`createRunService` 按 conn 组装压缩
 * 执行服务（R21：手动压缩编排的绑定依赖——registry / conditions 读口 /
 * sessionKkv / messages——构造期绑死交付，sessionKkv 与 messages 按连接现造，
 * 与 `ChatServiceFactory.createMessageTranscriptEffects` 同款先例；registry
 * 域内自持，取消键空间 `ABORT_KEY.compaction` 不变，红线 R6）。
 *
 * @module service/compaction-conditions/compaction-factory
 */

import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";
import type { CompactionEvaluationContext } from "@/internal/domain/model/compaction-conditions/compaction-condition-trigger.js";
import type { TokenizerFamilyRegistry } from "@/internal/domain/repo/tokenizer/port/tokenizer-family-registry.port.js";
import type { ProviderModelService } from "@/api/service/provider/port/provider-model.port.js";
import { DefaultCompactionConditionsService } from "@/api/service/compaction-conditions/impl/compaction-conditions.service.js";
import type { CompactionConditionsService } from "@/api/service/compaction-conditions/port/conditions.service.port.js";
import { DefaultCompactionConditionsStore } from "@/internal/domain/repo/compaction-conditions/impl/compaction-conditions-store.repository.js";
import { createKkvService } from "@/api/factory/kkv/create-kkv-service.js";
import { PromptTokenUsage } from "@/internal/domain/manager/tokenizer/prompt-usage.manager.js";
import { createSessionKkvService } from "@/internal/domain/repo/session-kkv/create-session-kkv-service.js";
import { DefaultMessageManager } from "@/internal/domain/manager/chat/message.manager.js";
import { SqliteSessionRepository } from "@/internal/domain/repo/chat/impl/sqlite-session.repository.js";
import { SqliteMessageRepository } from "@/internal/domain/repo/chat/impl/sqlite-message.repository.js";
import { SqliteVfsEntryRepository } from "@/internal/domain/repo/vfs/impl/sqlite-vfs-entry.repository.js";
import { SqliteMessageCheckpointRepository } from "@/internal/domain/repo/message-checkpoint/impl/sqlite-message-checkpoint.repository.js";
import { AbortRegistry } from "@/internal/domain/component/abort/abort-registry.js";
import { DefaultCompactionRunServiceImpl } from "@/api/service/compaction-conditions/impl/run-compaction.service.js";
import { ManualCompactionManager } from "@/internal/domain/manager/compaction-conditions/manual-compaction.manager.js";
import type { CompactionRunService } from "@/api/service/compaction-conditions/port/compaction-run.port.js";

/** 压缩域工厂的装配输入（按 conn 组装；tokenCounters / providerModels 供条件评估读口接线）。 */
interface CreateCompactionServiceDeps {
    readonly conn: TdbcConnection;
    readonly tokenCounters: TokenizerFamilyRegistry;
    readonly providerModels: ProviderModelService;
}

export const CompactionFactory = {
    /** Creates a {@link DefaultCompactionConditionsService} on KKV module `nm-compaction-conditions`（evaluator 类内组装，裁决 F；接线闭包在本工厂）。 */
    createConditionsStore({ conn, tokenCounters, providerModels }: CreateCompactionServiceDeps): CompactionConditionsService {
        return new DefaultCompactionConditionsService(
            new DefaultCompactionConditionsStore(createKkvService({ conn })),
            (evaluation: CompactionEvaluationContext) => providerModels.getContextWindow(evaluation.modelContext.savedModelId),
            async (evaluation: CompactionEvaluationContext) => {
                const override = await providerModels.getTokenCounterMode(evaluation.modelContext.savedModelId);
                if (!override.ok) return { kind: "failed", error: override.error } as const;
                return PromptTokenUsage.resolve(evaluation.sessionId, { layout: evaluation.layout, ctx: evaluation.ctx, savedModelId: evaluation.modelContext.savedModelId, registry: tokenCounters, tokenizerOverride: override.value, ...(evaluation.tools != null ? { tools: evaluation.tools } : {}) }, { sessionKkv: evaluation.sessionKkv, preferEstimate: true });
            },
        );
    },

    /** Creates a {@link DefaultCompactionRunServiceImpl}（R21）：手动压缩编排依赖按 conn 绑死交付。 */
    createRunService({ conn, tokenCounters, providerModels }: CreateCompactionServiceDeps): CompactionRunService {
        return new DefaultCompactionRunServiceImpl(new ManualCompactionManager({
            registry: new AbortRegistry(),
            conditions: CompactionFactory.createConditionsStore({ conn, tokenCounters, providerModels }),
            sessionKkv: createSessionKkvService(conn),
            messages: new DefaultMessageManager({ conn, sessions: new SqliteSessionRepository(conn), messages: new SqliteMessageRepository(conn), vfs: new SqliteVfsEntryRepository(conn), checkpoints: new SqliteMessageCheckpointRepository(conn) }),
        }));
    },
} as const;

/**
 * 规则保存后刷新会话规则快照并清空文件缓存。
 *
 * deps 只收 `conn` + `workplace`（R4 定案⑦：会话快照刷新进核心后，端上不再为
 * 这一次调用持有 sessionKkv 实例——管理器内部经 createSessionKkvService 现构，
 * repo 无状态、与 runtime 单例行为等价）。
 *
 * @module domain/manager/workplace/refresh-rule-snapshot
 */

import { RULE_SNAPSHOT_CANON_KEY, SESSION_KKV_DOMAIN_FILE_CACHE, SESSION_KKV_DOMAIN_RULE_SNAPSHOT } from "@/api/model/session-kkv/session-kkv-domains.js";
import { RuleSnapshotCodec } from "@/internal/domain/component/rule-snapshot-codec/rule-snapshot-codec.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";
import { createSessionKkvService } from "@/internal/domain/repo/session-kkv/create-session-kkv-service.js";
import type { WorkplaceService } from "@/internal/domain/model/workplace/workplace.js";

/** {@link RuleSnapshot.refresh} 依赖面。 */
export type RefreshRuleSnapshotDeps = {
    readonly conn: TdbcConnection;
    readonly workplace: Pick<WorkplaceService, "evaluateRuleView">;
};

/** 会话规则快照刷新集合（evaluate → 写快照 → 清 file_cache）。 */
export const RuleSnapshot = {
    /**
   * 规则保存后：evaluate → 写 `rule_snapshot`/`canon` → `clearDomain(file_cache)`。
   * 不改 Composer attachments（投影已无 workplace 半边，无规则 chip）。
   */
    async refresh(sessionId: string, deps: RefreshRuleSnapshotDeps): Promise<Result<void, AppError>> {
        const view = await deps.workplace.evaluateRuleView();
        if (!view.ok) return Result.err(view.error);
        const sessionKkv = createSessionKkvService(deps.conn);
        const entries = RuleSnapshotCodec.ruleViewToEntries(view.value);
        await sessionKkv.set(sessionId, SESSION_KKV_DOMAIN_RULE_SNAPSHOT, RULE_SNAPSHOT_CANON_KEY, RuleSnapshotCodec.serialize(entries));
        await sessionKkv.clearDomain(sessionId, SESSION_KKV_DOMAIN_FILE_CACHE);
        return Result.ok(undefined);
    },
} as const;

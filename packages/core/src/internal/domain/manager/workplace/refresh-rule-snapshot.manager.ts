/**
 * 规则保存后刷新会话规则快照并清空文件缓存。
 *
 * @module domain/manager/workplace/refresh-rule-snapshot
 */

import { RULE_SNAPSHOT_CANON_KEY, SESSION_KKV_DOMAIN_FILE_CACHE, SESSION_KKV_DOMAIN_RULE_SNAPSHOT } from "@/api/model/session-kkv/session-kkv-domains.js";
import { RuleSnapshotCodec } from "@/internal/domain/component/rule-snapshot-codec/rule-snapshot-codec.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import type { SessionKkvService } from "@/internal/domain/repo/session-kkv/port/session-kkv.port.js";
import type { WorkplaceService } from "@/internal/domain/model/workplace/workplace.js";

/** {@link refreshRuleSnapshot} 依赖面。 */
export type RefreshRuleSnapshotDeps = {
    readonly sessionKkv: Pick<SessionKkvService, "set" | "clearDomain">;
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
        const entries = RuleSnapshotCodec.ruleViewToEntries(view.value);
        await deps.sessionKkv.set(sessionId, SESSION_KKV_DOMAIN_RULE_SNAPSHOT, RULE_SNAPSHOT_CANON_KEY, RuleSnapshotCodec.serialize(entries));
        await deps.sessionKkv.clearDomain(sessionId, SESSION_KKV_DOMAIN_FILE_CACHE);
        return Result.ok(undefined);
    },
} as const;

/**
 * Composer 草稿仓储端口（session kkv `composer` 域 `draft` 键的读写清）。
 *
 * @module domain/repo/chat/composer-draft.port
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import type { AnnotateDraft } from "@/api/model/chat/annotate-draft.schema.js";
import type { ComposerDraft, ComposerDraftSaveInput } from "@/api/model/chat/composer-draft.schema.js";

/**
 * `session_kkv_entry(composer, draft)` 的读写契约：整份草稿一次写入，
 * 不设内存副本。会话删除时随 `clearSession` 整表清掉（SessionDataPurge）。
 */
export interface ComposerDraftRepositoryPort {
    /** 读该会话的草稿；缺行返回 `Result.ok(null)`，坏 JSON 由 parse 降级为空草稿。 */
    query(sessionId: string): Promise<Result<ComposerDraft | null, AppError>>;

    /** 覆盖写整份草稿（serializeJson 负责过滤非 attach 附件/坏区间/坏批注）；序列化为空时改为删键。 */
    save(sessionId: string, draft: ComposerDraftSaveInput & { annotates?: readonly AnnotateDraft[] }): Promise<Result<void, AppError>>;

    /** 删掉该会话的草稿键。 */
    clear(sessionId: string): Promise<Result<void, AppError>>;
}

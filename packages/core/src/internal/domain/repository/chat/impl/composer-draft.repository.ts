/**
 * Composer 草稿仓储（session kkv `composer` 域 `draft` 键的主人）。
 *
 * 域名与键名是「数据存在哪」的细节，只有本仓储自己知道（私有常量，不公开导出）；
 * 经 `TdbcTemplate` 直接读写 `session_kkv_entry`（composer 域不在 file_cache 分流
 * 分支，走旧表语句 `SessionKkvSql` 即可），不依赖 sessionKkv 管理器，保持 repo 层纯净。
 *
 * @module domain/repo/chat/composer-draft.repository
 */

import { ComposerDraftSchema, type ComposerDraft } from "@/api/model/chat/composer-draft.schema.js";
import type { AnnotateDraft } from "@/api/model/chat/annotate-draft.schema.js";
import type { ComposerDraftSaveInput } from "@/api/model/chat/composer-draft.schema.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { SessionKkvSql } from "@/internal/generated/sql/session-kkv/session_kkv.mapper.generated.js";
import { BaseRepository } from "../../common/base.repository.js";
import type { ComposerDraftRepositoryPort } from "../port/composer-draft.port.js";

/** composer 域：输入框整份草稿（正文/附件/确认区间/批注）存这个域的 `draft` 键。 */
const SESSION_KKV_DOMAIN_COMPOSER = "composer" as const;
/** composer 域单键：整份 ComposerDraft JSON。 */
const COMPOSER_DRAFT_KEY = "draft" as const;

export class ComposerDraftRepository extends BaseRepository implements ComposerDraftRepositoryPort {
    async query(sessionId: string): Promise<Result<ComposerDraft | null, AppError>> {
        const rows = await this.tdbcTemplate.query(SessionKkvSql.getByKey, { sessionId, domain: SESSION_KKV_DOMAIN_COMPOSER, key: COMPOSER_DRAFT_KEY });
        if (rows.length === 0) {
            return Result.ok(null);
        }
        return Result.ok(ComposerDraftSchema.parseJson(String(rows[0]!.value)));
    }

    async save(sessionId: string, draft: ComposerDraftSaveInput & { annotates?: readonly AnnotateDraft[] }): Promise<Result<void, AppError>> {
        const json = ComposerDraftSchema.serializeJson(draft);
        if (json == null) {
            return this.clear(sessionId);
        }
        await this.tdbcTemplate.execute(SessionKkvSql.upsert, { sessionId, domain: SESSION_KKV_DOMAIN_COMPOSER, key: COMPOSER_DRAFT_KEY, value: json });
        return Result.ok(undefined);
    }

    async clear(sessionId: string): Promise<Result<void, AppError>> {
        await this.tdbcTemplate.execute(SessionKkvSql.deleteLegacyByKey, { sessionId, domain: SESSION_KKV_DOMAIN_COMPOSER, key: COMPOSER_DRAFT_KEY });
        return Result.ok(undefined);
    }
}

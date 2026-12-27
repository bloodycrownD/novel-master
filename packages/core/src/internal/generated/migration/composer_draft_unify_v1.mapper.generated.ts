/**
 * 自动生成：scripts/gen-sql-mapper.mjs 从 resources/sql/mapper/composer-draft-unify-v1.mapper.xml 生成，勿手改。
 * namespace=composer_draft_unify_v1；语句 id 与 repo 方法同名；展开 include 后的完整模板文本。
 *
 * @module internal/generated/migration
 */

export const ComposerDraftUnifyV1Sql = {
    listComposerDraftRows: `SELECT id, composer_draft_json
    FROM chat_session
    WHERE composer_draft_json IS NOT NULL AND composer_draft_json != ''
`,
    deleteUserVfsPending: `DELETE FROM session_kkv_entry WHERE domain = 'user_vfs_pending'
`,
} as const;

/** 各语句的 #{param} 参数名清单（按出现序，供调用处对参与测试断言）。 */
export const ComposerDraftUnifyV1SqlParams = {
    listComposerDraftRows: [],
    deleteUserVfsPending: [],
} as const;

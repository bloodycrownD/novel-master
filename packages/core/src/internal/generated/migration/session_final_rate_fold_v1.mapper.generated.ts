/**
 * 自动生成：scripts/gen-sql-mapper.mjs 从 resources/sql/mapper/session-final-rate-fold-v1.mapper.xml 生成，勿手改。
 * namespace=session_final_rate_fold_v1；语句 id 与 repo 方法同名；展开 include 后的完整模板文本。
 *
 * @module internal/generated/migration
 */

export const SessionFinalRateFoldV1Sql = {
    listFinalRateRows: `SELECT k.session_id, k.value, s.run_state
    FROM session_kkv_entry k
    JOIN chat_session s ON s.id = k.session_id
    WHERE k.domain = 'stream_metrics' AND k.key = 'finalRate'
    ORDER BY k.session_id
`,
    deleteFinalRateRows: `DELETE FROM session_kkv_entry
    WHERE domain = 'stream_metrics'
`,
} as const;

/** 各语句的 #{param} 参数名清单（按出现序，供调用处对参与测试断言）。 */
export const SessionFinalRateFoldV1SqlParams = {
    listFinalRateRows: [],
    deleteFinalRateRows: [],
} as const;

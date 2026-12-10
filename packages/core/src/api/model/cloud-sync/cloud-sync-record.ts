/**
 * 云同步记账值契约（KKV `lastPullResult` / `lastPushResult` 的值形态，
 * desktop / mobile 共用单一真源）。
 *
 * 值形态是「结果枚举 + 可选明细」：
 * - 无明细（success / already_up_to_date）：裸枚举（mobile B4 底账的既有形态，逐字不变）；
 * - 带明细（error / cancelled）：`<枚举>:<明细>`，明细是记账时手里那个错误的
 *   `error.message`——这是数据不是展示文案（desktop 面板的「失败：<明细>」原文案
 *   由端上按枚举 + 明细自行拼装）。
 *
 * 读侧兼容（旧库两代旧值都要能读）：裸枚举按枚举收；旧桌面中文文案
 * （`成功：…` / `失败：…`）不是任何已知枚举形状，按「遗留展示文案」原样透传，
 * 由展示层原样显示（与写入时的语义一致）。解析永不抛错。
 *
 * @module api/model/cloud-sync/cloud-sync-record
 */

/** 记账结果枚举（mobile B4 底账的四个结果位）。 */
export type CloudSyncRecordOutcome = "success" | "already_up_to_date" | "error" | "cancelled";

/** 解析后的记账值：结果枚举 + 可选明细（遗留文案时 result 是原文，detail 缺省）。 */
export type CloudSyncRecordedResult = {
    readonly result: string;
    readonly detail?: string;
};

/** 四个结果枚举（parse 的前缀匹配序，互不为前缀）。 */
const RECORD_OUTCOMES: readonly CloudSyncRecordOutcome[] = ["success", "already_up_to_date", "error", "cancelled"];

/**
 * 记账值编解码（纯零件）：flow manager 记账时 {@link encode}，两端展示层读侧
 * {@link parse} 出枚举与明细（mobile 只消费枚举，desktop 拼装原文案）。
 */
export const CloudSyncRecordedResult = {
    /** 记账写入：无明细（或明细为空串）落裸枚举，有明细落 `<枚举>:<明细>`。 */
    encode(result: CloudSyncRecordOutcome, detail?: string): string {
        return detail != null && detail.length > 0 ? `${result}:${detail}` : result;
    },

    /** 记账读取：裸枚举 / `<枚举>:<明细>` 按枚举收；其余（旧中文文案）按遗留展示文案原样透传；空值收 undefined（无记账）。 */
    parse(raw: string | undefined): CloudSyncRecordedResult | undefined {
        if (raw == null || raw.trim().length === 0) return undefined;
        if ((RECORD_OUTCOMES as readonly string[]).includes(raw)) return { result: raw };
        const outcome = RECORD_OUTCOMES.find((candidate) => raw.startsWith(`${candidate}:`));
        if (outcome != null) {
            const detail = raw.slice(outcome.length + 1);
            return detail.length > 0 ? { result: outcome, detail } : { result: outcome };
        }
        return { result: raw };
    },
} as const;

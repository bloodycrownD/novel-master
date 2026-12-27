/**
 * 消息置位结果（hide 前缀 + show 后缀）的数据契约：hiddenCount 是锚点之前被设为隐藏的
 * 行数，shownCount 是从锚点起被设为可见的行数。
 *
 * @module api/model/message/message-floor
 */

/** 消息置位操作结果。 */
export interface SetMessageFloorResult {
    readonly hiddenCount: number;
    readonly shownCount: number;
}

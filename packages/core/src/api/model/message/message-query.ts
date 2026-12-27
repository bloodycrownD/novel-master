/**
 * 消息查询条件：会话、id 集合、角色、隐藏与否、序号范围与分页。
 *
 * @module api/model/message/message-query
 */

export interface MessageQuery {
    readonly sessionId?: string;
    readonly ids?: readonly string[];
    readonly role?: string;
    /** undefined 不过滤（含隐藏行）；false 只看未隐藏行；true 只看隐藏行。 */
    readonly hidden?: boolean;
    /** seq >= fromSeq。 */
    readonly fromSeq?: number;
    /** seq <= toSeq。 */
    readonly toSeq?: number;
    /** seq < beforeSeq。 */
    readonly beforeSeq?: number;
    readonly limit?: number;
    readonly offset?: number;
    /** true 按 seq 降序；否则升序。 */
    readonly descending?: boolean;
}

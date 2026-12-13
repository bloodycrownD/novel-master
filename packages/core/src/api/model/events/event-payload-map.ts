/**
 * 事件名到负载类型的对照表：`SimpleEventBus.subscribe` 的带类型重载以
 * `keyof EventPayloadMap` 为事件名约束，handler 负载随事件名收窄。
 *
 * 只登记 project.deleted 一个事件（方案名字表：老事件不进对照表）；未登记的
 * 事件名走原 `subscribe(eventType: string, …)` 重载，行为与类型照旧。
 *
 * @module api/model/events/event-payload-map
 */

import type { EVENT_PROJECT_DELETED, ProjectDeletedPayload } from "./event-types.js";

export interface EventPayloadMap {
    [EVENT_PROJECT_DELETED]: ProjectDeletedPayload;
}

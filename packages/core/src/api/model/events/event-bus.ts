/**
 * 事件总线的类型契约：总线实例的类型与订阅凭据。总线实现 SimpleEventBus 住
 * `api/common/events/simple-event-bus.ts`，两端从 `@novel-master/core/common` 取。
 *
 * @module api/model/events/event-bus
 */

import type { SimpleEventBus } from "@/api/common/events/simple-event-bus.js";

/** 订阅凭据：调用 `unsubscribe` 摘掉这一条订阅。 */
export interface EventSubscription {
    unsubscribe(): void;
}

// nm-style: keep-public — 事件总线实例的类型名（无生产直引）
export type EventBus = SimpleEventBus;

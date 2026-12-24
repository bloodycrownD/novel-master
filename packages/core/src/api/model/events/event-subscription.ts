/**
 * 订阅凭据：事件总线 `subscribe` 的返回物。总线实现 SimpleEventBus 住
 * `api/common/events/simple-event-bus.ts`，两端从 `@novel-master/core/common` 取。
 *
 * @module api/model/events/event-subscription
 */


/** 订阅凭据：调用 `unsubscribe` 摘掉这一条订阅。 */
export interface EventSubscription {
    unsubscribe(): void;
}


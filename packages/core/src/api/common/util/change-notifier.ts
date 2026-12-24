/**
 * 「一组事件 → 通知一批监听者」的收口：第一个监听者进来时才在总线上挂订阅，这组事件里任何一个到达就通知全部
 * 监听者；退订只摘监听者，总线上的订阅留着、不重复挂。界面层的「清单可能变了」经它转给 hook。
 *
 * @module api/common/util/change-notifier
 */

import type {EventSubscription} from "@/api/model/events/event-subscription.js";
import {SimpleEventBus} from "@/api/common/events/simple-event-bus.js";;

export class ChangeNotifier {
    private readonly listeners = new Set<() => void>();
    private subscriptions: EventSubscription[] | null = null;

    constructor(private readonly bus: Pick<SimpleEventBus, "subscribe">, private readonly eventTypes: readonly string[]) {}

    /** 登记一个监听者，返回退订函数。 */
    subscribe(listener: () => void): () => void {
        this.listeners.add(listener);
        this.subscriptions ??= this.eventTypes.map((eventType) => this.bus.subscribe(eventType, () => this.notify()));
        return () => {
            this.listeners.delete(listener);
        };
    }

    private notify(): void {
        for (const listener of this.listeners) {
            listener();
        }
    }
}

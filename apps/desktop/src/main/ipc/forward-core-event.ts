/**
 * 将 main 进程 eventBus 的项目 / 会话生命周期事件转发至 renderer。
 * 与 `nm:agent-stream` 通道分离：那边只推 agent 流式 / step / run 事件，这里是领域状态变更。
 */
import { EVENT_PROJECT_COPY, EVENT_PROJECT_CREATE, EVENT_PROJECT_DELETE, EVENT_SESSION_COPY, EVENT_SESSION_CREATE, EVENT_SESSION_DELETE, EVENT_SESSION_RENAME } from "@novel-master/core/model/events";
import { type SimpleEventBus } from "@novel-master/core/common";
import { IPC_CHANNELS, type CoreEventPayload } from "../../../shared/ipc-types.js";
import { EventForwarder } from "./event-forwarder.js";

const FORWARDED_EVENTS = [
    EVENT_PROJECT_CREATE,
    EVENT_PROJECT_COPY,
    EVENT_PROJECT_DELETE,
    EVENT_SESSION_CREATE,
    EVENT_SESSION_COPY,
    EVENT_SESSION_DELETE,
    EVENT_SESSION_RENAME,
] as const;

/** 注册如何解析用于事件转发的 renderer webContents。 */
export const CoreEventForwarder = EventForwarder.create<CoreEventPayload, [SimpleEventBus]>(IPC_CHANNELS.CORE_EVENT, {
    /** 将 runtime eventBus 订阅挂到 renderer IPC；cleanup 供 quit / rebootstrap。 */
    subscribe: (emit, eventBus) => {
        const subscriptions = FORWARDED_EVENTS.map((eventType) =>
            eventBus.subscribe(eventType, (payload: unknown) => {
                emit({ type: eventType, payload });
            }),
        );
        return () => {
            for (const sub of subscriptions) {
                sub.unsubscribe();
            }
        };
    },
});

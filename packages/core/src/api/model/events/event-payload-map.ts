/**
 * 事件名到负载类型的对照表：`SimpleEventBus.subscribe` 的带类型重载以
 * `keyof EventPayloadMap` 为事件名约束，handler 负载随事件名收窄。
 *
 * 登记 PROJECT / SESSION 两个领域的增删复制事件与 VFS 导入导出事件（老事件不进对照表）；未登记的
 * 事件名走原 `subscribe(eventType: string, …)` 重载，行为与类型照旧。
 *
 * @module api/model/events/event-payload-map
 */

import type {
    EVENT_PROJECT_COPY, EVENT_PROJECT_CREATE, EVENT_PROJECT_DELETE,
    EVENT_VFS_EXPORT_FINISHED, EVENT_VFS_EXPORT_STARTED, EVENT_VFS_IMPORT_FINISHED, EVENT_VFS_IMPORT_STARTED,
    EVENT_SESSION_COPY, EVENT_SESSION_CREATE, EVENT_SESSION_DELETE, EVENT_SESSION_RENAME,
    ProjectCopyPayload, ProjectCreatePayload, ProjectDeletePayload,
    SessionCopyPayload, SessionCreatePayload, SessionDeletePayload, SessionRenamePayload,
    VfsTransferPayload,
} from "./event-types.js";

export interface EventPayloadMap {
    [EVENT_PROJECT_CREATE]: ProjectCreatePayload;
    [EVENT_PROJECT_COPY]: ProjectCopyPayload;
    [EVENT_PROJECT_DELETE]: ProjectDeletePayload;
    [EVENT_SESSION_CREATE]: SessionCreatePayload;
    [EVENT_SESSION_COPY]: SessionCopyPayload;
    [EVENT_SESSION_DELETE]: SessionDeletePayload;
    [EVENT_SESSION_RENAME]: SessionRenamePayload;
    [EVENT_VFS_IMPORT_STARTED]: VfsTransferPayload;
    [EVENT_VFS_IMPORT_FINISHED]: VfsTransferPayload;
    [EVENT_VFS_EXPORT_STARTED]: VfsTransferPayload;
    [EVENT_VFS_EXPORT_FINISHED]: VfsTransferPayload;
}

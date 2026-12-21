/**
 * 事件在手机端的统一出口：界面关心的核心包事件只在这里订阅，再转成「变了」的通知。
 * 业务服务（项目、会话、导入导出）只做薄转发，不各自持有事件总线；
 * 发事件仍在核心包动作发生处。每多关心一组事件，只在本文件加一行订阅和一个方法。
 *
 * @module api/event/event.service
 */
import {ChangeNotifier} from '@novel-master/core/common';
import {
    EVENT_PROJECT_COPY,
    EVENT_PROJECT_CREATE,
    EVENT_PROJECT_DELETE,
    EVENT_SESSION_COPY,
    EVENT_SESSION_CREATE,
    EVENT_SESSION_DELETE,
    EVENT_SESSION_RENAME,
    EVENT_VFS_EXPORT_FINISHED,
    EVENT_VFS_EXPORT_STARTED,
    EVENT_VFS_IMPORT_FINISHED,
    EVENT_VFS_IMPORT_STARTED,
    type VfsTransferPayload,
} from '@novel-master/core/model/events';
import {Container} from '@/lib/container';

export class EventService {
    private readonly projectChanges = new ChangeNotifier(Container.get('eventBus'), [EVENT_PROJECT_CREATE, EVENT_PROJECT_COPY, EVENT_PROJECT_DELETE]);
    private readonly sessionChanges = new ChangeNotifier(Container.get('eventBus'), [EVENT_SESSION_CREATE, EVENT_SESSION_COPY, EVENT_SESSION_DELETE, EVENT_SESSION_RENAME]);
    private readonly transfers = new ChangeNotifier(Container.get('eventBus'), [EVENT_VFS_IMPORT_STARTED, EVENT_VFS_IMPORT_FINISHED, EVENT_VFS_EXPORT_STARTED, EVENT_VFS_EXPORT_FINISHED]);
    /** 进行中的导入导出数量：开始事件 +1、结束事件 -1。 */
    private activeCount = 0;

    constructor() {
        const bus = Container.get('eventBus');
        bus.subscribe<VfsTransferPayload>(EVENT_VFS_IMPORT_STARTED, () => { this.activeCount += 1; });
        bus.subscribe<VfsTransferPayload>(EVENT_VFS_EXPORT_STARTED, () => { this.activeCount += 1; });
        bus.subscribe<VfsTransferPayload>(EVENT_VFS_IMPORT_FINISHED, () => { this.activeCount -= 1; });
        bus.subscribe<VfsTransferPayload>(EVENT_VFS_EXPORT_FINISHED, () => { this.activeCount -= 1; });
    }

    /** 项目清单可能变了（新建、复制、删除）时通知，返回退订函数。 */
    subscribeProjectChanges(listener: () => void): () => void {
        return this.projectChanges.subscribe(listener);
    }

    /** 会话清单可能变了（新建、复制占位落库、删除、改名）时通知，返回退订函数。 */
    subscribeSessionChanges(listener: () => void): () => void {
        return this.sessionChanges.subscribe(listener);
    }

    /** 有导入导出开始或结束时通知，返回退订函数。 */
    subscribeTransfers(listener: () => void): () => void {
        return this.transfers.subscribe(listener);
    }

    /** 当前进行中的导入导出数量；0 = 空闲。 */
    get active(): number {
        return this.activeCount;
    }
}

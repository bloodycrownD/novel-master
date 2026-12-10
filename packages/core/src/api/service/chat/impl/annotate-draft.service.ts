/**
 * 批注草稿服务实现：即同一模块级单例 store 的引用（layer-exports-plan
 * §3.2 chat 行 H1 §4-22）。
 *
 * 行为不变口径：不新建实例——`annotateDraftService` 就是
 * `chatAnnotateDraftStore` 那一份进程内单例（bySession 状态与 listeners
 * 集合唯一），bundle 装配持同一引用。
 *
 * @module api/service/chat/impl/annotate-draft.service
 */

import { chatAnnotateDraftStore, type ChatAnnotateDraftStore } from "@/internal/domain/manager/chat/chat-annotate-draft-store.manager.js";
import type { AnnotateDraftService } from "../port/annotate-draft.port.js";

/**
 * 批注草稿服务实现：进程级单例语义不变（红线 R7）——private 字段持有
 * manager 层唯一 store 单例（构造注入），方法面逐字转调。
 */
export class AnnotateDraftServiceImpl implements AnnotateDraftService {
    constructor(private readonly store: ChatAnnotateDraftStore) {}

    subscribe(listener: Parameters<AnnotateDraftService["subscribe"]>[0]): () => void {
        return this.store.subscribe(listener);
    }

    list(sessionId: string | undefined) {
        return this.store.list(sessionId);
    }

    has(sessionId: string | undefined): boolean {
        return this.store.has(sessionId);
    }

    // nm-style: keep-public — R4 跨层唯一入口：store 单例住 core manager 层不出端口，
    // 生产调用方在 apps/desktop（project-composer-status 经端口消费），薄门面保留。
    chips(sessionId: string | undefined) {
        return this.store.chips(sessionId);
    }

    // nm-style: keep-public — R4 跨层唯一入口：store 单例住 core manager 层不出端口，
    // 生产调用方经 ServiceSet 端口消费（mobile composer-draft 合并通道），薄门面保留。
    union(projected: Parameters<AnnotateDraftService["union"]>[0], sessionId: string | undefined) {
        return this.store.union(projected, sessionId);
    }

    add(sessionId: string, draft: Parameters<AnnotateDraftService["add"]>[1]): void {
        this.store.add(sessionId, draft);
    }

    update(sessionId: string, id: string, patch: Parameters<AnnotateDraftService["update"]>[2]): void {
        this.store.update(sessionId, id, patch);
    }

    remove(sessionId: string, id: string): void {
        this.store.remove(sessionId, id);
    }

    clear(sessionId: string | undefined): void {
        this.store.clear(sessionId);
    }

    resetForTests(): void {
        this.store.resetForTests();
    }
}

/** 批注草稿服务单例：与 store 单例同一实例（进程内状态与监听器集合不变）。 */
export const annotateDraftService = new AnnotateDraftServiceImpl(chatAnnotateDraftStore);

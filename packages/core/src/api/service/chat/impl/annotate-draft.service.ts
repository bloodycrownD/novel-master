/**
 * 批注草稿服务实现：逐方法转调内部行 chatAnnotateDraftStore 的薄类。
 *
 * 行为不变口径（红线 R7）：store 是登记表常驻内部行——bySession 状态与
 * listeners 集合跨 install 换代保留，与今天的进程内单例一致；本服务经
 * 取值属性取到的是同一份 store 实例。
 *
 * @module api/service/chat/impl/annotate-draft.service
 */

import { CoreContainer } from "@/api/registry/core-container.js";
import type { AnnotateDraftService } from "../port/annotate-draft.port.js";

/**
 * 批注草稿服务实现：进程级单例语义不变（红线 R7）——store 经取值属性
 * 取常驻内部行 chatAnnotateDraftStore，方法面逐字转调。
 */
export class AnnotateDraftServiceImpl implements AnnotateDraftService {
    private get store() { return CoreContainer.get("chatAnnotateDraftStore"); }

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

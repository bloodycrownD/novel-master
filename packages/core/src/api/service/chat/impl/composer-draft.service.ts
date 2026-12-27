/**
 * Composer 草稿服务实现：逐方法转调内部行 composerDraftManager 的薄类。
 *
 * 草稿值不缓存（管理器无内存副本，每次直读 session kkv）；管理器是常驻内部行，
 * 订阅者集合跨 install 换代保留。
 *
 * @module api/service/chat/impl/composer-draft.service
 */

import { CoreContainer } from "@/api/registry/core-container.js";
import type { ComposerDraftService } from "../port/composer-draft.port.js";

export class DefaultComposerDraftService implements ComposerDraftService {
    private get manager() { return CoreContainer.get("composerDraftManager"); }

    get(sessionId: string): ReturnType<ComposerDraftService["get"]> {
        return this.manager.get(sessionId);
    }

    save(sessionId: string, draft: Parameters<ComposerDraftService["save"]>[1]): ReturnType<ComposerDraftService["save"]> {
        return this.manager.save(sessionId, draft);
    }

    addAnnotate(sessionId: string, draft: Parameters<ComposerDraftService["addAnnotate"]>[1]): ReturnType<ComposerDraftService["addAnnotate"]> {
        return this.manager.addAnnotate(sessionId, draft);
    }

    updateAnnotate(sessionId: string, id: string, patch: Parameters<ComposerDraftService["updateAnnotate"]>[2]): ReturnType<ComposerDraftService["updateAnnotate"]> {
        return this.manager.updateAnnotate(sessionId, id, patch);
    }

    removeAnnotate(sessionId: string, id: string): ReturnType<ComposerDraftService["removeAnnotate"]> {
        return this.manager.removeAnnotate(sessionId, id);
    }

    annotateChips(sessionId: string): ReturnType<ComposerDraftService["annotateChips"]> {
        return this.manager.annotateChips(sessionId);
    }

    clear(sessionId: string): ReturnType<ComposerDraftService["clear"]> {
        return this.manager.clear(sessionId);
    }

    resetAfterRollback(sessionId: string, message: Parameters<ComposerDraftService["resetAfterRollback"]>[1]): ReturnType<ComposerDraftService["resetAfterRollback"]> {
        return this.manager.resetAfterRollback(sessionId, message);
    }

    subscribe(listener: Parameters<ComposerDraftService["subscribe"]>[0]): () => void {
        return this.manager.subscribe(listener);
    }
}

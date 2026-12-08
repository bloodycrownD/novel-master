/**
 * 批注草稿服务端口（`@novel-master/core/service/chat`）：进程内会话批注
 * 草稿的订阅 / CRUD / chip 投影（layer-exports-plan §3.2 chat 行 H1 §4-22）。
 *
 * 实现即同一模块级单例 store（bundle 持引用非新建），进程内单例状态与
 * 监听器集合不变；成员与 store 方法逐一对应。
 *
 * @module api/service/chat/port/annotate-draft.port
 */

import type { AnnotateDraft } from "@/internal/domain/model/chat/annotate-draft.schema.js";
import type { MessageAttachment } from "@/internal/domain/model/chat/message-attachment.schema.js";

/** 批注草稿会话单的订阅回调：sessionId 维度通知。 */
type AnnotateDraftListener = (sessionId: string) => void;

/**
 * 批注草稿服务契约：进程内会话 Map（subscribe / CRUD / chip 投影）。
 * 允许 App 经本服务读写；禁止写入 `composer_draft_json`。
 */
export interface AnnotateDraftService {
    /** 订阅草稿变化（sessionId 维度）；返回取消订阅函数。 */
    subscribe(listener: AnnotateDraftListener): () => void;
    /** 读本会话未发送批注草稿（快照）。 */
    list(sessionId: string | undefined): readonly AnnotateDraft[];
    /** 本会话是否有未发送批注。 */
    has(sessionId: string | undefined): boolean;
    /** 按 path 聚合一只 annotate 预览 chip（`source:user_ops` + `action:annotate`）。 */
    chips(sessionId: string | undefined): MessageAttachment[];
    /** 投影结果 ∪ annotate store chips（按 path 一只）。 */
    union(projected: readonly MessageAttachment[], sessionId: string | undefined): MessageAttachment[];
    /** 新增一条批注草稿。 */
    add(sessionId: string, draft: AnnotateDraft): void;
    /** 更新一条批注说明（按 id）。 */
    update(sessionId: string, id: string, patch: Pick<AnnotateDraft, "userAnnotation"> & Partial<Pick<AnnotateDraft, "originalText">>): void;
    /** 删除一条批注草稿。 */
    remove(sessionId: string, id: string): void;
    /** append 成功后清空本会话批注。 */
    clear(sessionId: string | undefined): void;
    /** 测试用：清空全部会话批注（既有 store 公开成员，随服务面忠实迁移）。 */
    resetForTests(): void;
}

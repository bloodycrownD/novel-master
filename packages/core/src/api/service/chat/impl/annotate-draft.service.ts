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

import { chatAnnotateDraftStore } from "@/internal/domain/manager/chat/chat-annotate-draft-store.manager.js";
import type { AnnotateDraftService } from "../port/annotate-draft.port.js";

/** 批注草稿服务单例：与 store 单例同一实例（进程内状态与监听器集合不变）。 */
export const annotateDraftService: AnnotateDraftService = chatAnnotateDraftStore;

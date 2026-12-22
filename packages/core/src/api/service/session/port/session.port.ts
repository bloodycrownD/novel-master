/**
 * Chat 会话能力契约：会话 CRUD / 模板复制 / 全量复制（chat 域的对外端口）。
 *
 * 原 port.ts 拆分落位（core-api-internal 接口布局统一）。
 *
 * 实现由 `api/service/chat/impl` 提供；工具与编排侧依赖本端口，不依赖 service。
 *
 * @module api/service/session/port/session.port
 */
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import type { Session } from "@/api/model/session/session.js";
import type { SessionQueryParams, SessionUpdateChanges, SessionDeleteParams } from "@/internal/domain/model/session/session.js";

/** 会话的查询、新建、更新、删除，加全量复制。 */
export interface SessionService {
    /** 按条件列未删除的会话；顶层会话传 `parentSessionId: null`，列某会话的子会话传它的编号。 */
    queryByParams(params: SessionQueryParams): Promise<Result<Session[], AppError>>;

    /** 按编号取未删除的会话；没有返回 null。 */
    queryById(id: string): Promise<Result<Session | null, AppError>>;

    /** 新建会话并把项目模板复制进会话的文件域。`options.autoTitlePrefix` 传入时由核心按项目内现有命名起名去重编号（前缀由调用方按当前语言取译文）。 */
    create(projectId: string, options?: {title?: string | null; autoTitlePrefix?: string}): Promise<Result<Session, AppError>>;

    /** 改会话行上的列：标题、输入框草稿、智能体绑定，给了哪个改哪个；返回改后的会话。 */
    updateByParams(changes: SessionUpdateChanges): Promise<Result<Session, AppError>>;

    /**
     * 批量软删除：事务内守卫（全部在用 + 整树没有生成中的会话）通过后整树标记
     * `deleted_at_ms`，数据留待用户手动点「数据清理」时真删。整批成功或整批失败；
     * 任一会话仍在生成 → `SESSION_BUSY`（params.id 带第一个忙碌的会话 id）。
     */
    deleteByParams(params: SessionDeleteParams): Promise<Result<void, AppError>>;

    /**
     * 异步复制：校验来源（在用、非 copying/failed）后落一个 `copying` 占位会话
     * （带来源 id 与 `MAX(seq)` 边界），**不复制任何数据**；实际复制由
     * 复制状态机后台分批完成。来源为占位（含 failed 半成品）→
     * `SESSION_COPYING`。
     */
    copy(id: string): Promise<Result<Session, AppError>>;

}

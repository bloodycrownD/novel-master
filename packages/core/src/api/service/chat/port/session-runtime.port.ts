/**
 * chat run 时段 runtime 读口（`@novel-master/core/service/chat`）：两端
 * runtime 装配的 sessions 字段类型（layer-exports-plan §3.2 chat 行
 * H1 §4-33 的窄接口——原 SessionRuntimeSlice 管理器别名的归位形态）。
 * messages 读口已归位 message 域（api/service/message/port/message-runtime.port）。
 *
 * 值由登记表 sessions 行交付的门面服务实例承担
 * （DefaultSessionRuntimeService，行体 `new`，类内持管理器实例）；
 * 实现类名留在 internal，应用只认本端口。
 *
 * @module api/service/chat/port/session-runtime.port
 */

import type { Session } from "@/api/model/session/session.js";
import type { SessionQueryParams, SessionUpdateChanges, SessionDeleteParams } from "@/internal/domain/model/session/session.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";

/**
 * run 时段会话读口：会话 CRUD 端口面 ∪ agent 链建子会话的
 * 管理器独有方法（createSubSession）。成员签名照抄 session 域的
 * SessionService（api/service 不同域互引为零，两口结构等价；实现类
 * DefaultSessionRuntimeService 同时满足两口）。
 */
export interface SessionRuntimeService {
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

    /** 建子会话（agent 链 P0-3）。 */
    createSubSession(parentSessionId: string, projectId: string, title?: string | null): Promise<Result<Session, AppError>>;

    /** 分叉：新建一个会话，带上源会话到锚点消息为止的目录条目、文件版本、消息与检查点。 */
    fork(sessionId: string, upToMessageId: string): Promise<Result<Session, AppError>>;

}

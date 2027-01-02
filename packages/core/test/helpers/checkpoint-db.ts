/**
 * 快照 / 回滚 / 版本清理测试的内存库上下文（自建库直驱形态）。
 *
 * 为什么不走 novel-master-fixture：checkpoint 域测试需要直接操作 vfs 条目 / 版本行、
 * 消息仓储与维护任务，而不依赖模板拉取与默认 agent / 模型种子。本 helper 只依赖主
 * barrel（不含 agent 域）与 src 相对路径，bootstrap + repo 直插项目/会话行，不触发
 * workspace 初始化链；新建会话没有默认模型，追加消息请用 `user` 角色。
 *
 * 快照模型（快照瘦身）：消息只携带 `snapshot_version` 截断点，没有独立快照表。
 * `NULL` = 没有快照（只删消息）；`''` = 拍快照时工作区从未有过版本（回滚清空）；
 * 其余为截断点版本号。
 *
 * @module test/helpers/checkpoint-db
 */

import { TdbcOpen } from "@novel-master/core/common";
import { BETTER_SQLITE3_DRIVER_NAME, BetterSqlite3Register } from "@novel-master/tdbc-driver-better-sqlite3";
import { NovelMasterBootstrap } from "../../src/internal/bootstrap/novel-master-bootstrap.js";
import { MessageManager } from "../../src/internal/domain/manager/message/message.manager.js";
import { VfsManager } from "../../src/internal/domain/manager/vfs/vfs.manager.js";
import type { SessionManager } from "../../src/internal/domain/manager/session/session.manager.js";
import type { VfsVersionManager } from "../../src/internal/domain/manager/vfs/vfs-version.manager.js";
import { freshCore, getInternalRow } from "./fresh-core.js";
import { unwrap } from "./result-unwrap.js";
import type { MessageCheckpointManager } from "../../src/internal/domain/manager/message/message-checkpoint.manager.js";
import type { SessionFsService } from "../../src/api/service/session-fs/port/session-fs.port.js";
import { SqliteProjectRepository } from "../../src/internal/domain/repository/project/impl/sqlite-project.repository.js";
import { SessionRepository } from "../../src/internal/domain/repository/session/impl/session.repository.js";
import { SqliteVfsEntryRepository } from "../../src/internal/domain/repository/vfs/impl/sqlite-vfs-entry.repository.js";
import { SqliteVfsRevisionRepository } from "../../src/internal/domain/repository/vfs/impl/sqlite-vfs-revision.repository.js";
import { SqliteVfsContentRepository } from "../../src/internal/domain/repository/vfs/impl/sqlite-vfs-content.repository.js";
import type { VfsContentPort } from "../../src/internal/domain/repository/vfs/port/vfs-content.port.js";
import type { Project } from "@/api/model/project/project.js";
import type { Session } from "@/api/model/session/session.js";
import type { TdbcConnection } from "../../src/api/driver/tdbc.js";
import { Random } from "../../src/api/common/util/random.js";
import { TdbcTemplate } from "../../src/internal/infra/tdbc/logic/tdbc-template.js";
import { VfsRoots } from "../../src/api/model/vfs/vfs-roots.js";
import { NovelMasterChatMessage } from "@novel-master/core/model/message";

export type CheckpointDb = {
    readonly conn: TdbcConnection;
    readonly contentStore: VfsContentPort;
    readonly entryRepo: SqliteVfsEntryRepository;
    readonly revisionRepo: SqliteVfsRevisionRepository;
    readonly vfs: VfsManager;
    readonly versions: VfsVersionManager;
    readonly messages: MessageManager;
    readonly sessions: SessionManager;
    readonly messageCheckpoint: MessageCheckpointManager;
    readonly sessionFs: SessionFsService;
    createProject(projectId: string): Promise<Project>;
    createSession(projectId: string, sessionId: string): Promise<Session>;
    /** 往会话追加一条消息（seq 由仓储分配）。 */
    appendMessage(sessionId: string, role: string, text: string): Promise<NovelMasterChatMessage>;
    /** 在会话 workplace 子树内写一个文件（rel 为树内相对路径，如 `a.md`）。 */
    writeWorkplaceFile(projectId: string, sessionId: string, rel: string, content: string): Promise<void>;
    /** 在会话 workplace 子树内建一个目录。 */
    mkdirWorkplaceDir(projectId: string, sessionId: string, rel: string): Promise<void>;
    /** 读一条消息持久化后的 snapshot_version（NULL 返回 null，空串原样返回）。 */
    snapshotVersionOf(messageId: string): Promise<string | null>;
};

let suffixCounter = 0;

/**
 * 打开 bootstrap 过的内存库并装配快照测试面。
 *
 * @param options.wrapConn 可选的连接装饰（如 SQL 计数层）：必须在 bootstrap 与
 *   service 装配**之前**包上——service 构造时持有 conn 引用，装配后再包不生效。
 */
export async function openCheckpointDb(options?: { wrapConn?: (raw: TdbcConnection) => TdbcConnection }): Promise<CheckpointDb> {
    BetterSqlite3Register.register();
    const rawConn = await TdbcOpen.open("tdbc:sqlite:file::memory:", { driver: BETTER_SQLITE3_DRIVER_NAME, filename: ":memory:" });
    const conn = options?.wrapConn ? options.wrapConn(rawConn) : rawConn;
    // 装一代测试条目先于 bootstrap（与 novel-master-fixture 同序）：bootstrap 的可选
    // 种子段经登记表行取连接，条目晚装会让种子段跳过。
    freshCore(conn);
    await NovelMasterBootstrap.init(conn);
    const tdbcTemplate = new TdbcTemplate(conn);
    const entryRepo = new SqliteVfsEntryRepository(tdbcTemplate);
    const revisionRepo = new SqliteVfsRevisionRepository(tdbcTemplate);
    const contentStore = new SqliteVfsContentRepository(tdbcTemplate);
    const vfs = new VfsManager();
    const messages = new MessageManager();
    const core = freshCore(conn);
    const now = Date.now();
    return {
        conn,
        contentStore,
        entryRepo,
        revisionRepo,
        vfs,
        versions: getInternalRow("vfsVersionManager"),
        messages,
        sessions: getInternalRow("sessionManager"),
        messageCheckpoint: core.get("messageCheckpointManager"),
        sessionFs: core.get("sessionFsService"),
        async createProject(projectId: string): Promise<Project> {
            const project: Project = { id: projectId, name: projectId, createdAtMs: now, updatedAtMs: now };
            unwrap(await new SqliteProjectRepository(tdbcTemplate).insert(project));
            return project;
        },
        async createSession(projectId: string, sessionId: string): Promise<Session> {
            const session: Session = { id: sessionId, projectId, title: null, parentSessionId: null, createdAtMs: now, updatedAtMs: now, deletedAtMs: null, agentId: null, modelId: null };
            unwrap(await new SessionRepository(tdbcTemplate).insert(session));
            return session;
        },
        async appendMessage(sessionId: string, role: string, text: string): Promise<NovelMasterChatMessage> {
            const appended = await messages.append(sessionId, NovelMasterChatMessage.builder().role(role).content([{ type: "text", text }]).build());
            if (!appended.ok) throw appended.error;
            return appended.value;
        },
        async writeWorkplaceFile(projectId: string, sessionId: string, rel: string, content: string): Promise<void> {
            const written = await vfs.write(`${VfsRoots.sessionWorkplace(projectId, sessionId)}/${rel}`, content);
            if (!written.ok) throw written.error;
        },
        async mkdirWorkplaceDir(projectId: string, sessionId: string, rel: string): Promise<void> {
            const made = await vfs.mkdir(`${VfsRoots.sessionWorkplace(projectId, sessionId)}/${rel}`);
            if (!made.ok) throw made.error;
        },
        async snapshotVersionOf(messageId: string): Promise<string | null> {
            const rows = await conn.query<{ snapshot_version: string | null }>("SELECT snapshot_version FROM chat_message WHERE id = ?", [messageId]);
            return rows[0]?.snapshot_version ?? null;
        },
    };
}

/** 唯一的测试隔离后缀（同进程内递增，防内存库间无隔离需求但名称要稳定唯一）。 */
export function checkpointTestId(prefix: string): string {
    suffixCounter += 1;
    return `${prefix}-${Random.uuid().slice(0, 8)}-${suffixCounter}`;
}

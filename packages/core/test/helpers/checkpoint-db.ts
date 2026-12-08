/**
 * Step 5 检查点紧凑记录测试的内存库上下文（自建库直驱形态）。
 *
 * 为什么不走 novel-master-fixture：fixture 链 import `@novel-master/core/agent`
 * 子 barrel，tsx 经 sourcemap 把 dist 加载重映射回 src，而 agent 域在 Step 10
 * （file-based 仓储）收口前 import 的 agent_definition 生成物已随 Step 1 删除——
 * 模块图加载即炸。本 helper 只依赖主 barrel（不含 agent 域）与 src 相对路径，
 * bootstrap + repo 直插项目/会话/消息行，不触发 workspace 初始化链。
 *
 * @module test/helpers/checkpoint-db
 */

import {  TdbcOpen  } from "@novel-master/core";
import {  BETTER_SQLITE3_DRIVER_NAME, BetterSqlite3Register  } from "@novel-master/tdbc-driver-better-sqlite3";
import {  NovelMasterBootstrap  } from "../../src/internal/bootstrap/novel-master-bootstrap.js";
import {  VfsManager  } from "../../src/internal/domain/manager/vfs/vfs.manager.js";
import {  DefaultMessageManager  } from "../../src/internal/domain/manager/chat/message.manager.js";
import {  RevisionAwareVfsService  } from "../../src/internal/domain/manager/vfs/revision-aware.manager.js";
import {  MessageCheckpointFactory  } from "../../src/internal/bootstrap/message-checkpoint/message-checkpoint-factory.js";
import {  SessionFsServiceFactory  } from "../../src/internal/bootstrap/session-fs/create-session-fs-service.js";
import type {  DefaultMessageCheckpointService  } from "../../src/internal/domain/manager/message-checkpoint/message-checkpoint.manager.js";
import type {  DefaultMessageRollbackService  } from "../../src/internal/domain/manager/message-checkpoint/message-rollback.manager.js";
import type {  SessionFsService  } from "../../src/api/service/session-fs/port/session-fs.port.js";
import {  SqliteMessageCheckpointRepository  } from "../../src/internal/domain/repo/message-checkpoint/impl/sqlite-message-checkpoint.repository.js";
import {  SqliteProjectRepository  } from "../../src/internal/domain/repo/chat/impl/sqlite-project.repository.js";
import {  SqliteSessionRepository  } from "../../src/internal/domain/repo/chat/impl/sqlite-session.repository.js";
import {  SqliteMessageRepository  } from "../../src/internal/domain/repo/chat/impl/sqlite-message.repository.js";
import {  SqliteVfsEntryRepository  } from "../../src/internal/domain/repo/vfs/impl/sqlite-vfs-entry.repository.js";
import {  SqliteVfsRevisionRepository  } from "../../src/internal/domain/repo/vfs/impl/sqlite-vfs-revision.repository.js";
import {  SessionFiles  } from "../../src/internal/domain/manager/message-checkpoint/list-session-files.manager.js";
import {  SqliteVfsContentStore  } from "../../src/internal/domain/repo/vfs/impl/sqlite-vfs-content-store.repository.js";
import type {  VfsContentStore  } from "../../src/internal/domain/repo/vfs/port/vfs-content-store.port.js";
import type {  ChatMessageData  } from "../../src/internal/domain/model/chat/message.js";
import type {  ChatProject  } from "../../src/internal/domain/model/chat/project.js";
import type {  ChatSession  } from "../../src/internal/domain/model/chat/session.js";
import type {  TdbcConnection  } from "../../src/internal/infra/tdbc/ports/connection.port.js";
import {  Random  } from "../../src/internal/common/random.js";

export type CheckpointDb = {
    readonly conn: TdbcConnection;
    readonly contentStore: VfsContentStore;
    readonly checkpointRepo: SqliteMessageCheckpointRepository;
    readonly entryRepo: SqliteVfsEntryRepository;
    readonly revisionRepo: SqliteVfsRevisionRepository;
    readonly vfs: RevisionAwareVfsService;
    readonly messages: DefaultMessageManager;
    readonly messageCheckpoint: DefaultMessageCheckpointService;
    readonly rollback: DefaultMessageRollbackService;
    readonly sessionFs: SessionFsService;
    createProject(projectId: string): Promise<ChatProject>;
    createSession(projectId: string, sessionId: string): Promise<ChatSession>;
    /** 往会话追加一条消息（seq 由仓储分配）。 */
    appendMessage(sessionId: string, role: string, text: string): Promise<ChatMessageData>;
    /** 在会话 workplace 子树内写一个文件（rel 为树内相对路径，如 `a.md`）。 */
    writeWorkplaceFile(projectId: string, sessionId: string, rel: string, content: string): Promise<void>;
    /** 在会话 workplace 子树内建一个目录。 */
    mkdirWorkplaceDir(projectId: string, sessionId: string, rel: string): Promise<void>;
};

let suffixCounter = 0;

/**
 * 打开 bootstrap 过的内存库并装配 checkpoint 测试面。
 *
 * @param options.wrapConn 可选的连接装饰（如 SQL 计数层）：必须在 bootstrap 与
 *   service 装配**之前**包上——service 构造时持有 conn 引用，装配后再包不生效。
 */
export async function openCheckpointDb(options?: { wrapConn?: (raw: TdbcConnection) => TdbcConnection }): Promise<CheckpointDb> {
    BetterSqlite3Register.register();
    const rawConn = await TdbcOpen.open("tdbc:sqlite:file::memory:", { driver: BETTER_SQLITE3_DRIVER_NAME, filename: ":memory:" });
    const conn = options?.wrapConn ? options.wrapConn(rawConn) : rawConn;
    await NovelMasterBootstrap.bootstrap(conn);
    // content-store 的 pack 写/读分派已随统一路径重做拆除（纯 blob），新装库的
    // 默认装配完全可用——夹具与生产同构，全部走默认 SqliteVfsContentStore，
    // 写入与回滚链共享同一键空间。
    const entryRepo = new SqliteVfsEntryRepository(conn);
    const revisionRepo = new SqliteVfsRevisionRepository(conn);
    const checkpointRepo = new SqliteMessageCheckpointRepository(conn);
    const contentStore = new SqliteVfsContentStore(conn);
    // 阶段二：单树内层直接产出管理器、消息面走管理器（truncateAfter 等
    // 管理器独有方法已不进门面），与生产装配同构。
    const vfs = new RevisionAwareVfsService(conn, new VfsManager(entryRepo));
    const messages = new DefaultMessageManager({ conn, sessions: new SqliteSessionRepository(conn), messages: new SqliteMessageRepository(conn), vfs: entryRepo, checkpoints: checkpointRepo });
    const now = Date.now();
    return {
        conn,
        contentStore,
        checkpointRepo,
        entryRepo,
        revisionRepo,
        vfs,
        messages,
        messageCheckpoint: MessageCheckpointFactory.create(conn),
        rollback: MessageCheckpointFactory.createRollback(conn),
        sessionFs: SessionFsServiceFactory.create(conn),
        async createProject(projectId: string): Promise<ChatProject> {
            const project: ChatProject = { id: projectId, name: projectId, createdAtMs: now, updatedAtMs: now };
            await new SqliteProjectRepository(conn).insert(project);
            return project;
        },
        async createSession(projectId: string, sessionId: string): Promise<ChatSession> {
            const session: ChatSession = { id: sessionId, projectId, title: null, parentSessionId: null, createdAtMs: now, updatedAtMs: now, deletedAtMs: null, copyStatus: null, copySourceSessionId: null, copySourceSeq: null };
            await new SqliteSessionRepository(conn).insert(session);
            return session;
        },
        async appendMessage(sessionId: string, role: string, text: string): Promise<ChatMessageData> {
            const appended = await messages.append(sessionId, role, { blocks: [{ type: "text", text }] });
            if (!appended.ok) throw appended.error;
            return appended.value;
        },
        async writeWorkplaceFile(projectId: string, sessionId: string, rel: string, content: string): Promise<void> {
            const written = await vfs.write(SessionFiles.workplacePath(projectId, sessionId, rel), content);
            if (!written.ok) throw written.error;
        },
        async mkdirWorkplaceDir(projectId: string, sessionId: string, rel: string): Promise<void> {
            const made = await vfs.mkdir(SessionFiles.workplacePath(projectId, sessionId, rel));
            if (!made.ok) throw made.error;
        },
    };
}

/** 唯一的测试隔离后缀（同进程内递增，防内存库间无隔离需求但名称要稳定唯一）。 */
export function checkpointTestId(prefix: string): string {
    suffixCounter += 1;
    return `${prefix}-${Random.uuid().slice(0, 8)}-${suffixCounter}`;
}

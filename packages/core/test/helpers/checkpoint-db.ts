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

import { TdbcOpen } from "@novel-master/core/common";
import {  BETTER_SQLITE3_DRIVER_NAME, BetterSqlite3Register  } from "@novel-master/tdbc-driver-better-sqlite3";
import {  NovelMasterBootstrap  } from "../../src/internal/bootstrap/novel-master-bootstrap.js";
import {  MessageManager  } from "../../src/internal/domain/manager/message/message.manager.js";
import {  VfsManager  } from "../../src/internal/domain/manager/vfs/vfs.manager.js";
import { freshCore } from "./fresh-core.js";
import { unwrap } from "./result-unwrap.js";
import type { MessageCheckpointService } from "../../src/api/service/message/port/message-checkpoint.port.js";
import type { MessageRollbackService, SessionFsService } from "../../src/api/service/session-fs/port/session-fs.port.js";
import {  SqliteMessageCheckpointRepository  } from "../../src/internal/domain/repository/message/impl/sqlite-message-checkpoint.repository.js";
import {  SqliteProjectRepository  } from "../../src/internal/domain/repository/project/impl/sqlite-project.repository.js";
import {  SessionRepository  } from "../../src/internal/domain/repository/session/impl/session.repository.js";
import {  SqliteVfsEntryRepository  } from "../../src/internal/domain/repository/vfs/impl/sqlite-vfs-entry.repository.js";
import {  SqliteVfsRevisionRepository  } from "../../src/internal/domain/repository/vfs/impl/sqlite-vfs-revision.repository.js";
import {  SessionFilesManager  } from "../../src/internal/domain/manager/message/session-files.manager.js";
import {  SqliteVfsContentRepository  } from "../../src/internal/domain/repository/vfs/impl/sqlite-vfs-content.repository.js";
import type {  VfsContentPort  } from "../../src/internal/domain/repository/vfs/port/vfs-content.port.js";
import type {  Project  } from "@/api/model/project/project.js";
import type {  Session  } from "@/api/model/session/session.js";
import type {  TdbcConnection  } from "../../src/api/driver/tdbc.js";
import {  Random  } from "../../src/api/common/util/random.js";
import { TdbcTemplate } from "../../src/internal/infra/tdbc/logic/tdbc-template.js";
import {  CheckpointPayload  } from "../../src/internal/domain/component/message/checkpoint-payload-codec.js";
import { NovelMasterChatMessage } from '@novel-master/core/model/message';

export type CheckpointDb = {
    readonly conn: TdbcConnection;
    readonly contentStore: VfsContentPort;
    readonly checkpointRepo: SqliteMessageCheckpointRepository;
    readonly entryRepo: SqliteVfsEntryRepository;
    readonly revisionRepo: SqliteVfsRevisionRepository;
    readonly vfs: VfsManager;
    readonly messages: MessageManager;
    readonly messageCheckpoint: MessageCheckpointService;
    readonly rollback: MessageRollbackService;
    readonly sessionFs: SessionFsService;
    createProject(projectId: string): Promise<Project>;
    createSession(projectId: string, sessionId: string): Promise<Session>;
    /** 往会话追加一条消息（seq 由仓储分配）。 */
    appendMessage(sessionId: string, role: string, text: string): Promise<NovelMasterChatMessage>;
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
    // 装一代测试条目先于 bootstrap（与 novel-master-fixture 同序）：bootstrap 的可选
    // 种子段（内置技能 / general.yaml）经登记表行取连接（对象装配拍板②取值属性行间
    // 取），条目晚装会让种子段「未登记：conn」跳过——general.yaml 补种用例要的就是
    // 这一段，必须先装。
    freshCore(conn);
    await NovelMasterBootstrap.init(conn);
    // content-store 的 pack 写/读分派已随统一路径重做拆除（纯 blob），新装库的
    // 默认装配完全可用——夹具与生产同构，全部走默认 SqliteVfsContentRepository，
    // 写入与回滚链共享同一键空间。
    const tdbcTemplate = new TdbcTemplate(conn);
    const entryRepo = new SqliteVfsEntryRepository(tdbcTemplate);
    const revisionRepo = new SqliteVfsRevisionRepository(tdbcTemplate);
    const checkpointRepo = new SqliteMessageCheckpointRepository(tdbcTemplate);
    const contentStore = new SqliteVfsContentRepository(tdbcTemplate);
    // 对象装配拍板②：VfsManager 构造零参（inner 经取值属性取内部行
    // vfsManager，仓储一律经内部行 repos 取当代连接的仓储——上面的 freshCore(conn)
    // 已装代，与夹具自建仓储同连接、同默认 content store）。
    const vfs = new VfsManager();
    // 阶段二：单树内层直接产出管理器、消息面走管理器（truncateAfter 等
    // 管理器独有方法已不进门面），与生产装配同构。对象装配拍板②：DefaultMessageManager
    // 的依赖全部改类内取值属性（conn 经 CoreContainer 取当代条目、仓储按连接现造），
    // 构造零参；本夹具的 wrapped conn 先经 freshCore 装进条目，管理器首次取值即当代连接。
    const messages = new MessageManager();
    const now = Date.now();
    return {
        conn,
        contentStore,
        checkpointRepo,
        entryRepo,
        revisionRepo,
        vfs,
        messages,
        messageCheckpoint: freshCore(conn).get("messageCheckpointManager"),
        rollback: freshCore(conn).get("messageCheckpointManager"),
        sessionFs: freshCore(conn).get("sessionFsService"),
        async createProject(projectId: string): Promise<Project> {
            const project: Project = { id: projectId, name: projectId, createdAtMs: now, updatedAtMs: now };
            unwrap(await new SqliteProjectRepository(tdbcTemplate).insert(project));
            return project;
        },
        async createSession(projectId: string, sessionId: string): Promise<Session> {
            const session: Session = { id: sessionId, projectId, title: null, parentSessionId: null, createdAtMs: now, updatedAtMs: now, deletedAtMs: null, agentConfig: null };
            unwrap(await new SessionRepository(tdbcTemplate).insert(session));
            return session;
        },
        async appendMessage(sessionId: string, role: string, text: string): Promise<NovelMasterChatMessage> {
            const appended = await messages.append(sessionId, NovelMasterChatMessage.builder().role(role).content([{ type: "text", text }]).build());
            if (!appended.ok) throw appended.error;
            return appended.value;
        },
        async writeWorkplaceFile(projectId: string, sessionId: string, rel: string, content: string): Promise<void> {
            const written = await vfs.write(SessionFilesManager.workplacePath(projectId, sessionId, rel), content);
            if (!written.ok) throw written.error;
        },
        async mkdirWorkplaceDir(projectId: string, sessionId: string, rel: string): Promise<void> {
            const made = await vfs.mkdir(SessionFilesManager.workplacePath(projectId, sessionId, rel));
            if (!made.ok) throw made.error;
        },
    };
}

/**
 * 旧 checkpointRepo.hasCheckpoint 单点读口的现行等价：锚点按 (sessionId, messageIds)
 * 条件查询非空即有（读口已收进条件查询）。
 */
export async function hasCheckpoint(repo: SqliteMessageCheckpointRepository, sessionId: string, messageId: string): Promise<boolean> {
    const anchors = unwrap(await repo.queryByParams({ sessionId, messageIds: [messageId] }));
    return anchors.length > 0;
}

/**
 * 记录树读取：旧 checkpoints.loadRecordTree 读口已收进条件查询（锚点 queryByParams +
 * 记录行 queryRecordsByParams），组装逻辑与 message-checkpoint.manager 的私有实现同形态。
 */
export async function loadRecordTree(
    repo: SqliteMessageCheckpointRepository,
    sessionId: string,
    messageId: string,
): Promise<Map<string, number> | null> {
    const anchors = unwrap(await repo.queryByParams({ sessionId, messageIds: [messageId] }));
    if (anchors.length === 0) return null;
    const recordHash = anchors[0]!.recordHash;
    const records = unwrap(await repo.queryRecordsByParams({ recordHashes: [recordHash] }));
    const tree = new Map<string, number>();
    for (const entry of CheckpointPayload.decode(records[0]!.payload)) {
        tree.set(entry.path, entry.version);
    }
    return tree;
}

/** 唯一的测试隔离后缀（同进程内递增，防内存库间无隔离需求但名称要稳定唯一）。 */
export function checkpointTestId(prefix: string): string {
    suffixCounter += 1;
    return `${prefix}-${Random.uuid().slice(0, 8)}-${suffixCounter}`;
}

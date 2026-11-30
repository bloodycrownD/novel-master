/**
 * Shared Novel Master CLI runtime (DB open + service factories).
 *
 * @module runtime
 */

import { mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { deflateSync, inflateSync } from "node:zlib";
import { TokenizerNodeRegister } from "@novel-master/tokenizer-driver-node";
import {
  bootstrapNovelMaster,
  createPersistentPreferences,
  createPersistentState,
  open,
  registerZlibCodecAccelerator,
  type PersistentPreferences,
  type PersistentState,
  type TdbcConnection,
} from "@novel-master/core";
import { userVfsUnifiedToolTurnFlag } from "@novel-master/core/feature-flags";
import { type AppError, Result } from "@novel-master/core/errors";

import { formatCliError } from "./cli-errors.js";

import { createAgentRegistryService, createAgentStreamRegistry, createAgentAbortRegistry } from "@novel-master/core/agent";
import { createCompactionConditionEvaluator, createCompactionConditionsStore, type CompactionConditionEvaluator, type CompactionConditionsStore } from "@novel-master/core/compaction";
import { SimpleEventBus } from "@novel-master/core/events";
import {
  createMessageService,
  createMessageTranscriptEffectsService,
  createProjectService,
  createSessionService,
  createUserVfsTurnServiceBundle,
  type MessageService,
  type MessageTranscriptEffectsService,
  type ProjectService,
  type SessionService,
  type UserVfsTurnService,
} from "@novel-master/core/chat";
import {
  createProviderServices,
  createDefaultTokenCounterRegistry,
  type ModelRequestService,
  type ProviderModelService,
  type ProviderService,
  type ProviderServiceBundle,
  type SecretStore,
  type TokenCounterRegistry,
} from "@novel-master/core/provider";
import { createSmartSortRuleService, type SmartSortRuleService } from "@novel-master/core/smart-sort-rule";
import { createMessageCheckpointService, type MessageCheckpointService } from "@novel-master/core/message-checkpoint";
import { createSessionFsService, type SessionFsService } from "@novel-master/core/session-fs";
import { createPhysicalVfsService, createScopedVfsService, type PhysicalVfsService, type VfsScope, type VfsService } from "@novel-master/core/vfs";
import { createWorkplaceService, type WorkplaceService } from "@novel-master/core/workplace";
import { createSessionKkvService, type SessionKkvService } from "@novel-master/core/session-kkv";
import { createSkillsService, type SkillService } from "@novel-master/core/skills";
import type { AgentAbortRegistry, AgentRegistryService, AgentStreamRegistry } from "@novel-master/core/agent";
import { BetterSqlite3Register } from "@novel-master/tdbc-driver-better-sqlite3";
import { createCompositeSecretStore, createEnvSecretStore, resolveSkspDriver, resolveSkspNameFromPlatform, type PlatformSkspName } from "@novel-master/core/sksp";
import { SkspMacRegister } from "@novel-master/sksp-mac";
import { SkspWindowsRegister } from "@novel-master/sksp-windows";
import { SkspLinuxRegister } from "@novel-master/sksp-linux";
import { createAgentMockModelRequests } from "./agent/mock-llm.js";
import { installE2eLlmFetchCapture } from "./test/e2e-llm-fetch.js";
import { CliScopeResolver } from "./config/resolve-scope.js";
import { extractDbPath } from "./vfs/parse-args.js";

const DEFAULT_DB = "./.novel-master/novel.db";

/**
 * 根据当前进程平台注册对应的 SKSP driver，并返回其注册名。
 *
 * 之所以显式走 `resolveSkspNameFromPlatform`，而不是直接写死 `"windows"`，
 * 是因为之前 macOS/Linux 上跑 CLI 时会静默落到 windows driver，行为不对。
 * 现在改成：darwin→macos、win32→windows、linux→linux，其它平台走
 * `Result.err`（INFRA_UNSUPPORTED_PLATFORM）——无 driver 的平台在启动
 * 早期就明确报错，而不是悄悄用错驱动。
 */
export function registerPlatformSkspDriver(platform: string = process.platform): Result<PlatformSkspName, AppError> {
  const name = resolveSkspNameFromPlatform(platform);
  if (!name.ok) return name;
  if (name.value === "macos") {
    SkspMacRegister.register();
  } else if (name.value === "linux") {
    SkspLinuxRegister.register();
  } else {
    SkspWindowsRegister.register();
  }
  return name;
}

/**
 * Resolves database file path: NOVEL_MASTER_DB > --db > default.
 */
export function resolveDbPath(argv: readonly string[]): string {
  if (process.env.NOVEL_MASTER_DB) {
    return process.env.NOVEL_MASTER_DB;
  }
  const fromFlag = extractDbPath(argv).dbPath;
  if (fromFlag != null) {
    return fromFlag;
  }
  return DEFAULT_DB;
}

/** 关库前先等后台清理收尾：清理被 close 截断只会让下一次启动从头再排一遍队。 */
function closeAfterSettles(conn: TdbcConnection, pending: Promise<unknown>): TdbcConnection {
  return {
    execute: (sql, parameters) => conn.execute(sql, parameters),
    query: <T extends Record<string, unknown> = Record<string, unknown>>(sql: string, parameters?: readonly unknown[]) =>
      conn.query<T>(sql, parameters),
    batch: (sql, parametersList) => conn.batch(sql, parametersList),
    transaction: (fn) => conn.transaction(fn),
    close: async () => {
      await pending.catch(() => undefined);
      await conn.close();
    },
  };
}

/** Open connection with all domain services wired. */
export interface NovelMasterRuntime {
  readonly conn: TdbcConnection;
  readonly state: PersistentState;
  readonly preferences: PersistentPreferences;
  readonly projects: ProjectService;
  readonly sessions: SessionService;
  readonly messages: MessageService;
  /** hide/show/truncate 消息 transcript（不 capture worktree 块）。 */
  readonly messageTranscriptEffects: MessageTranscriptEffectsService;
  readonly sessionFs: SessionFsService;
  readonly messageCheckpoint: MessageCheckpointService;
  readonly scope: CliScopeResolver;
  readonly eventBus: SimpleEventBus;
  readonly compactionConditions: CompactionConditionsStore;
  readonly compactionConditionEvaluator: CompactionConditionEvaluator;
  globalVfs(): VfsService;
  projectVfs(projectId: string): VfsService;
  sessionVfs(projectId: string, sessionId: string): VfsService;
  /** 只读物理树（全局文件浏览器）：跨域拼接只读视图，无任何写方法。 */
  physicalVfs(): PhysicalVfsService;
  workplace(scope: VfsScope): WorkplaceService;
  /** 两域技能服务（清单 / 合并视图 / 读写 / 启停 / 复制删除）。 */
  skills(): SkillService;
  readonly secretStore: SecretStore;
  readonly providers: ProviderService;
  readonly providerModels: ProviderModelService;
  readonly modelRequests: ModelRequestService;
  readonly savedModels: ProviderServiceBundle["savedModelRepo"];
  /** {@link AgentTurnRuntimePort} 别名；与 savedModels 同源。 */
  readonly savedModelRepo: ProviderServiceBundle["savedModelRepo"];
  readonly providerRepo: ProviderServiceBundle["providerRepo"];
  /** 用户 VFS U-A-U-A 落库；runAgentTurn flush 前置。 */
  readonly userVfsTurn: UserVfsTurnService;
  /** 会话级规则快照 / file_cache；Agent write upsert 与常驻工作区共用。 */
  readonly sessionKkv: SessionKkvService;
  /** 智能排序规则管理（sort-rule 命令组与 workplace smart 排序共用）。 */
  readonly smartSortRule: SmartSortRuleService;
  readonly agentRegistry: AgentRegistryService;
  /**
   * Agent abort registry：按 sessionId 索引在途 run 的 controller。
   *
   * D6（CLI 补注入）：此前 CLI 不注入、`runAgentTurn` 走
   * `agentAbortRegistry?.register(...)` 空安全分支——后果是 task `sessionId`
   * 续用子会话的并发硬互斥闭包 `runtime.agentAbortRegistry?.has(id) ?? true`
   * 永远走保守拒绝分支（在途判据恒真、续用能力形同虚设）。补注入后三端
   * 判据同源，生产路径不再命中那个缺 registry 的降级分支。
   *
   * 字段名与 core `AgentTurnRuntimePort` 对齐：同名 `abortRegistry` 在 app
   * runtime 上是泛化 registry（desktop/mobile），CLI 只有 Agent 一种长任务，
   * 因此直接以门面字段注入，避免被 core 当成泛化实例按裸 sessionId 派发。
   */
  readonly agentAbortRegistry: AgentAbortRegistry;
  /** 按 sessionId 索引 in-flight run 的流句柄，供订阅 / 取消订阅。 */
  readonly streamRegistry: AgentStreamRegistry;
  readonly tokenCounters: TokenCounterRegistry;
  readonly dbPath: string;
}

/**
 * Opens SQLite, bootstraps full schema, and returns service handles.
 * preferences 读的 `Result` 失败沿返回值交给上层（错误通道迁移四期），由 main.ts 统一出口收口。
 */
export async function createNovelMasterRuntime(argv: readonly string[]): Promise<Result<NovelMasterRuntime, AppError>> {
  BetterSqlite3Register.register();
  const skspName = registerPlatformSkspDriver();
  if (!skspName.ok) return Result.err(skspName.error);
  TokenizerNodeRegister.register();
  // Node 侧原生 zlib 加速器（P1-4）：core 禁止静态 import node: 模块，
  // 由 CLI 运行时注册。未注册（RN）时 core 全走 fflate，行为不变。
  // 注意：compressZlib 目前恒不传 level，下面三元里的 level 分支是给
  // 将来 level 透传预留的；保持它是因为加速器契约里 level 是可选形参。
  registerZlibCodecAccelerator({
    deflate: (data, level) => (level === undefined ? deflateSync(data) : deflateSync(data, { level })),
    inflate: (data) => inflateSync(data),
  });
  const dbPath = resolve(resolveDbPath(argv));
  await mkdir(dirname(dbPath), { recursive: true });

  const conn = await open(`tdbc:sqlite:file:${dbPath}`, { driver: "better-sqlite3" });
  await bootstrapNovelMaster(conn);

  const projects = createProjectService(conn);
  const sessions = createSessionService(conn);
  // CLI 与桌面端共用同一个库文件：打开即清一轮已标记删除的项目/会话并续做异步复制，不等它跑完才响应命令。
  const pendingPurge = projects.purgeDeleted();
  pendingPurge.then(
    (purged) => {
      if (!purged.ok) console.error(formatCliError(purged.error));
    },
    () => undefined,
  );
  const pendingSessionPurge = sessions.purgeDeleted();
  pendingSessionPurge.then(
    (purged) => {
      if (!purged.ok) console.error(formatCliError(purged.error));
    },
    () => undefined,
  );
  const pendingCopies = sessions.resumeCopies();
  pendingCopies.then(
    (resumed) => {
      if (!resumed.ok) console.error(formatCliError(resumed.error));
    },
    () => undefined,
  );

  const state = createPersistentState(conn);
  const smartSortRule = createSmartSortRuleService(conn);
  const preferences = createPersistentPreferences(conn);
  const unifiedTurnPref = await preferences.getUserVfsUnifiedToolTurn();
  if (!unifiedTurnPref.ok) return Result.err(unifiedTurnPref.error);
  userVfsUnifiedToolTurnFlag.refresh(unifiedTurnPref.value);
  const scope = new CliScopeResolver(state);

  const dbStore = resolveSkspDriver(skspName.value).createStore(conn);
  const envStore = process.env.NM_SKSP_DISABLE_ENV === "1" ? undefined : createEnvSecretStore();
  const secretStore = createCompositeSecretStore({
    db: dbStore,
    env: envStore,
  });
  if (process.env.NM_LLM_E2E_FETCH === "1" && process.env.NM_AGENT_MOCK_LLM !== "1") {
    installE2eLlmFetchCapture();
  }
  const providerBundle = createProviderServices(conn, secretStore);
  const modelRequests = process.env.NM_AGENT_MOCK_LLM === "1" ? createAgentMockModelRequests() : providerBundle.modelRequests;

  const tokenCounters = createDefaultTokenCounterRegistry({});

  const eventBus = new SimpleEventBus();
  const compactionConditions = createCompactionConditionsStore(conn);
  const messages = createMessageService(conn);
  const messageTranscriptEffects = createMessageTranscriptEffectsService(conn);
  const sessionKkv = createSessionKkvService(conn);
  const { userVfsTurn } = createUserVfsTurnServiceBundle(conn);

  const compactionConditionEvaluator = createCompactionConditionEvaluator({
    conditionsStore: compactionConditions,
    tokenCounters,
    providerModels: providerBundle.providerModels,
  });

  const agentRegistry = createAgentRegistryService(conn, state);
  const streamRegistry = createAgentStreamRegistry();
  // D6：进程内单例（Map 薄封装），runAgentTurn 入口即注册 controller。
  const agentAbortRegistry = createAgentAbortRegistry();

  return Result.ok({
    conn: closeAfterSettles(conn, pendingPurge),
    state,
    preferences,
    dbPath,
    eventBus,
    compactionConditions,
    compactionConditionEvaluator,
    agentRegistry,
    streamRegistry,
    agentAbortRegistry,
    tokenCounters,
    projects,
    sessions: createSessionService(conn, { state, agentRegistry }),
    messages,
    messageTranscriptEffects,
    sessionFs: createSessionFsService(conn),
    messageCheckpoint: createMessageCheckpointService(conn),
    sessionKkv,
    scope,
    globalVfs: () => createScopedVfsService(conn, { kind: "global" }),
    projectVfs: (projectId) => createScopedVfsService(conn, { kind: "project", projectId }),
    sessionVfs: (projectId, sessionId) =>
      createScopedVfsService(conn, {
        kind: "session",
        projectId,
        sessionId,
      }),
    physicalVfs: () => createPhysicalVfsService(conn),
    workplace: (scope) => createWorkplaceService(conn, scope),
    skills: () => createSkillsService(conn),
    secretStore,
    providers: providerBundle.providers,
    providerModels: providerBundle.providerModels,
    modelRequests,
    savedModels: providerBundle.savedModelRepo,
    savedModelRepo: providerBundle.savedModelRepo,
    providerRepo: providerBundle.providerRepo,
    userVfsTurn,
    smartSortRule,
  });
}

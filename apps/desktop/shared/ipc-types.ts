/**
 * IPC channel names and serializable DTOs shared by main, preload, and renderer.
 * Single source of truth — handlers must not invent ad-hoc channel strings.
 *
 * 搜索配置的模板族（`SearchEngineTemplate` / `CustomEngineDef`）
 * 是 core 的同一份定义——DTO 只做类型引用（type-only，运行期纯 JSON 形状），
 * 不另抄一份以免与 core 校验口径漂移。
 */
import type { CustomEngineDef, SearchEngineTemplate } from "@novel-master/core/model/search";
import type { McpAuthType, McpTransportType } from "@novel-master/core/model/mcp";
// MCP 响应 DTO 直接引用 core 形状（照 SearchConfigDto 引用 core 模板族的口径）；re-export 供 renderer 侧 import（不直连 core）。
export type { McpAuthType, McpServerConfig, McpServerStatus, McpTransportType } from "@novel-master/core/model/mcp";
import type { ErrorKey, MessageLike } from "@novel-master/core/common";
import type { AgentPromptLayout } from "@novel-master/core/model/prompt";
// AgentPromptLayout 直接引用 core 形状（照 McpServerConfig 引用口径）；re-export 供 renderer 侧 import（不直连 core）。
export type { AgentPromptLayout };
import type { VfsEntryRule } from "@novel-master/core/model/vfs";
export type { VfsEntryRule };
import type { ChatLinkRoute, ComposerDraftTokenRange, MessageAttachment, RollbackConfirmDescriptor, SkillToolRef } from "@novel-master/core/model/chat";
// composer 零件端点（spec §2.3 chat 行）的扫描/链接/回滚响应直接引用 core 形状（照 McpServerConfig 引用口径）；re-export 供 renderer 侧 import（不直连 core）。
export type { ChatLinkRoute, ComposerDraftTokenRange, RollbackConfirmDescriptor, SkillToolRef };

/** core 文案 descriptor 的 wire 形（`MessageDescriptor` 去 string 分支；值经 coreT 翻译）。 */
type CoreDescriptorDto = Exclude<MessageLike, string>;

export const IPC_CHANNELS = {
    BOOTSTRAP_STATUS: "nm:bootstrap/status",
    BOOTSTRAP_REBOOTSTRAP: "nm:bootstrap/rebootstrap",
    AGENT_STREAM: "nm:agent-stream",
    /** Main → renderer：core 项目 / 会话生命周期事件（created / copied / deleted 等）原样转发 */
    CORE_EVENT: "nm:core-event",
    /** Main → renderer：agentActive refcount 变化（工具卡「执行中」等） */
    AGENT_ACTIVITY: "nm:agent/activity",
    AGENT_ACTIVITY_GET: "nm:agent/activity/get",
    /** Main → renderer：VFS / worktree 可视变更通知（消费方 ① 刷新 Explorer） */
    WORKSPACE_MUTATED: "nm:workspace/mutated",
    /** Main → renderer：规则差集 → Composer workplace 附件建议（不含 workspaceMutated） */
    COMPOSER_ATTACHMENTS_SUGGEST: "nm:composer/attachmentsSuggest",
    /** Main → renderer：用户消息已 append（清 annotate；勿与 started/RUN_* 混用） */
    AGENT_USER_MESSAGE_APPENDED: "nm:agent/userMessageAppended",

    SCOPE_GET: "nm:scope/get",
    SCOPE_SET_PROJECT: "nm:scope/setProject",
    SCOPE_SET_SESSION: "nm:scope/setSession",

    PROJECTS_LIST: "nm:projects/list",
    PROJECTS_CREATE: "nm:projects/create",
    PROJECTS_RENAME: "nm:projects/rename",
    PROJECTS_DELETE: "nm:projects/delete",

    SESSIONS_LIST_BY_PROJECT: "nm:sessions/listByProject",
    SESSIONS_CREATE: "nm:sessions/create",
    SESSIONS_RENAME: "nm:sessions/rename",
    SESSIONS_DELETE: "nm:sessions/delete",
    SESSIONS_GET_COMPOSER_DRAFT: "nm:sessions/getComposerDraft",
    SESSIONS_SET_COMPOSER_DRAFT: "nm:sessions/setComposerDraft",
    SESSIONS_PROJECT_COMPOSER_STATUS: "nm:sessions/projectComposerStatus",
    /** 会话级：绑定 agent 到会话（agentId=null 解绑回 follow）。 */
    SESSIONS_SET_AGENT_BINDING: "nm:sessions/setAgentBinding",
    /** 会话级：覆盖模型（modelId=null 清除覆盖，mode/agentId 保持现状）。 */
    SESSIONS_SET_MODEL_OVERRIDE: "nm:sessions/setModelOverride",

    APP_UI_GET: "nm:app-ui/get",
    APP_UI_SET: "nm:app-ui/set",

    VFS_READ: "nm:vfs/read",
    VFS_WRITE: "nm:vfs/write",
    VFS_MKDIR: "nm:vfs/mkdir",
    VFS_DELETE: "nm:vfs/delete",
    VFS_RENAME: "nm:vfs/rename",
    VFS_MOVE_BATCH: "nm:vfs/moveBatch",
    VFS_ZIP_EXPORT: "nm:vfs/zipExport",
    VFS_ZIP_IMPORT: "nm:vfs/zipImport",
    /** 弹框选 zip 读字节（技能导入预检用，预检在 Renderer） */
    VFS_ZIP_PICK: "nm:vfs/zipPick",
    /** 字节直写导入（不弹框；技能新建弹窗创建时整包落盘用） */
    VFS_ZIP_IMPORT_BYTES: "nm:vfs/zipImportBytes",
    /** 角色卡导入（PNG/JSON → 子树替换） */
    VFS_CHARACTER_CARD_IMPORT: "nm:vfs/characterCardImport",
    /** 弹框选单个本机文件（只回路径，不读字节；导入编排在 Renderer 走既有批量通道） */
    VFS_FILE_PICK: "nm:vfs/filePick",
    /** 单文件另存导出（plan 单条目 → 保存框 → writeFile） */
    VFS_FILE_EXPORT: "nm:vfs/fileExport",
    /** 本机路径批量 ingest（plan + 可选 apply） */
    VFS_BATCH_INGEST_FROM_PATHS: "nm:vfs/batchIngestFromPaths",
    /** 导出物化到临时目录（供 startDrag） */
    VFS_BATCH_EXPORT_STAGE: "nm:vfs/batchExportStage",
    /** 清理 export staging 临时目录（dragEnd / 取消 / 失败） */
    VFS_BATCH_CLEAR_STAGING: "nm:vfs/batchClearStaging",
    /** Main：webContents.startDrag（preload send，非 invoke） */
    VFS_START_DRAG: "nm:vfs/startDrag",
    /** Main → renderer：startDrag 失败（send 无回传，经事件 toast） */
    VFS_START_DRAG_FAILED: "nm:vfs/startDragFailed",
    /** 文件历史：按绝对路径列版本序列（变更点 37；界面入口归 Step 14） */
    VFS_FILE_HISTORY_LIST: "nm:vfs/fileHistoryList",
    /** 文件历史：单文件还原到指定版本（墓碑版本 = 恢复已删除文件） */
    VFS_FILE_HISTORY_RESTORE: "nm:vfs/fileHistoryRestore",
    /** 路径根解析：按业务编号取根绝对路径（界面进程不许自拼根，vfs-path-interface §5.4） */
    VFS_RESOLVE_ROOT: "nm:vfs/resolveRoot",
    /** 路径原语：join / relative / basename / dirname / displayRelative / hasPrefix 六种操作一个通道 */
    VFS_PATH: "nm:vfs/path",
    /** 聊天链接目标探测：候选根逐个试探，返回首个命中的绝对路径或 null（意图识别留在界面） */
    VFS_RESOLVE_CHAT_LINK: "nm:vfs/resolveChatLink",

    WORKPLACE_BUILD_LIST_ROWS: "nm:workplace/buildListRows",
    WORKPLACE_UPDATE_RULE: "nm:workplace/updateRule",
    WORKPLACE_GET_RULE: "nm:workplace/getRule",
    WORKPLACE_CYCLE_INCLUSION: "nm:workplace/cycleInclusion",
    WORKPLACE_TOGGLE_DIR_RULE: "nm:workplace/toggleDirRule",

    SESSIONS_PULL_TEMPLATE: "nm:sessions/pullTemplate",
    SESSIONS_PUSH_TEMPLATE: "nm:sessions/pushTemplate",

    MESSAGES_LIST: "nm:messages/list",
    MESSAGES_APPEND: "nm:messages/append",
    MESSAGES_EDIT: "nm:messages/edit",
    MESSAGES_HIDE: "nm:messages/hide",
    MESSAGES_SHOW: "nm:messages/show",
    MESSAGES_HIDE_RANGE: "nm:messages/hideRange",
    MESSAGES_SHOW_RANGE: "nm:messages/showRange",
    MESSAGES_TRUNCATE_AFTER: "nm:messages/truncateAfter",
    MESSAGES_DELETE: "nm:messages/delete",
    MESSAGES_FORK: "nm:messages/fork",
    MESSAGES_ROLLBACK: "nm:messages/rollback",
    MESSAGES_SET_FLOOR: "nm:messages/setFloor",
    // composer 零件端点（spec §2.3 chat 行）：renderer 的 composer/链接/工具卡/
    // 回滚确认/正文消费点全部改走这里，main 侧一行转调核心 ChatParts / 扫描服务。
    MESSAGES_COMPOSER_QUERY: "nm:messages/composerQuery",
    MESSAGES_COMPOSER_REPLACE: "nm:messages/composerReplace",
    MESSAGES_TOKENS_FROM_PICKER: "nm:messages/tokensFromPicker",
    MESSAGES_PARTITION_CHIPS: "nm:messages/partitionChips",
    MESSAGES_SEND_INTENT: "nm:messages/sendIntent",
    MESSAGES_SCAN_FOR_SEND: "nm:messages/scanForSend",
    MESSAGES_LINK_ROUTE: "nm:messages/linkRoute",
    MESSAGES_SKILL_TOOL_REFS: "nm:messages/skillToolRefs",
    MESSAGES_TOOL_CARD_PATH: "nm:messages/toolCardPath",
    MESSAGES_ROLLBACK_CONFIRM: "nm:messages/rollbackConfirm",
    MESSAGES_BODY_TEXT: "nm:messages/bodyText",
    MESSAGES_FORMAT_TOKEN: "nm:messages/formatToken",

    AGENT_RUN: "nm:agent/run",
    AGENT_ABORT: "nm:agent/abort",
    /** 统一取消入口：请求体 `{ kind, id }`，取消对应类别的在途任务。 */
    NM_RUN_ABORT: "nm:run/abort",
    AGENT_RUN_IS_ACTIVE: "nm:agent/runIsActive",
    AGENT_RESOLVE_CURRENT: "nm:agent/resolveCurrent",
    AGENT_LIST_PICKER: "nm:agent/listPicker",
    AGENT_SET_CURRENT: "nm:agent/setCurrent",

    MODEL_LIST_PICKER: "nm:model/listPicker",
    MODEL_SET_CURRENT: "nm:model/setCurrent",

    PROMPT_REAL_PREVIEW: "nm:prompt/realPreview",
    PROMPT_CHAT_TOKEN_LABEL: "nm:prompt/chatTokenLabel",
    PROMPT_CHAT_TOKEN_UPDATED: "nm:prompt/chatTokenUpdated",
    PROMPT_AGENT_META: "nm:prompt/agentMeta",

    COMPACTION_MANUAL: "nm:compaction/manual",

    PREFERENCES_GET_LLM_STREAM: "nm:preferences/getLlmStream",
    PREFERENCES_SET_LLM_STREAM: "nm:preferences/setLlmStream",
    PREFERENCES_GET_SUBAGENT_STREAM: "nm:preferences/getSubagentStream",
    PREFERENCES_SET_SUBAGENT_STREAM: "nm:preferences/setSubagentStream",
    PREFERENCES_GET_THINKING_CONTEXT: "nm:preferences/getThinkingContext",
    PREFERENCES_SET_THINKING_CONTEXT: "nm:preferences/setThinkingContext",
    PREFERENCES_GET_USER_VFS_UNIFIED_TOOL_TURN: "nm:preferences/getUserVfsUnifiedToolTurn",
    PREFERENCES_SET_USER_VFS_UNIFIED_TOOL_TURN: "nm:preferences/setUserVfsUnifiedToolTurn",
    PREFERENCES_GET_VFS_VERSION_RETENTION_LIMIT: "nm:preferences/getVfsVersionRetentionLimit",
    PREFERENCES_SET_VFS_VERSION_RETENTION_LIMIT: "nm:preferences/setVfsVersionRetentionLimit",

    PROVIDERS_LIST: "nm:providers/list",
    PROVIDERS_GET: "nm:providers/get",
    PROVIDERS_CREATE: "nm:providers/create",
    PROVIDERS_EDIT: "nm:providers/edit",
    PROVIDERS_DELETE: "nm:providers/delete",

    PROVIDER_MODELS_SAVED_LIST: "nm:providerModels/savedList",
    PROVIDER_MODELS_FETCH: "nm:providerModels/fetch",
    PROVIDER_MODELS_SUGGEST_LIST: "nm:providerModels/suggestList",
    PROVIDER_MODELS_SAVE: "nm:providerModels/save",
    PROVIDER_MODELS_DELETE_SAVED: "nm:providerModels/deleteSaved",
    PROVIDER_MODELS_GET_SAVED: "nm:providerModels/getSaved",
    PROVIDER_MODELS_UPDATE_SETTINGS: "nm:providerModels/updateSettings",
    PROVIDER_MODELS_RESET_CONTEXT_WINDOW: "nm:providerModels/resetContextWindow",
    PROVIDER_MODELS_EDIT_SAVED: "nm:providerModels/editSaved",
    PROVIDER_MODELS_SET_ENABLED: "nm:providerModels/setEnabled",

    AGENT_REGISTRY_LIST: "nm:agentRegistry/list",
    AGENT_REGISTRY_GET: "nm:agentRegistry/get",
    AGENT_REGISTRY_UPSERT: "nm:agentRegistry/upsert",
    AGENT_REGISTRY_UPDATE: "nm:agentRegistry/update",
    AGENT_REGISTRY_DELETE: "nm:agentRegistry/delete",
    AGENT_REGISTRY_CREATE_BLANK: "nm:agentRegistry/createBlank",

    AGENT_YAML_EXPORT: "nm:agentYaml/export",
    AGENT_YAML_IMPORT: "nm:agentYaml/import",

    AGENT_REGISTRY_ASSESS_STORED_CONFIG: "nm:agentRegistry/assessStoredConfig",
    AGENT_REGISTRY_STORED_CONFIG_LABELS: "nm:agentRegistry/storedConfigLabels",
    AGENT_REGISTRY_DEFAULT_DEFINITION: "nm:agentRegistry/defaultDefinition",
    AGENT_REGISTRY_VALIDATE_PROMPT_LAYOUT: "nm:agentRegistry/validatePromptLayout",

    SMART_SORT_RULE_LIST: "nm:sort-rule/list",
    SMART_SORT_RULE_CREATE: "nm:sort-rule/create",
    SMART_SORT_RULE_UPDATE: "nm:sort-rule/update",
    SMART_SORT_RULE_DELETE: "nm:sort-rule/delete",
    SMART_SORT_RULE_DELETE_BATCH: "nm:sort-rule/deleteBatch",
    SMART_SORT_RULE_SET_ENABLED: "nm:sort-rule/setEnabled",
    SMART_SORT_RULE_SET_ENABLED_BATCH: "nm:sort-rule/setEnabledBatch",
    SMART_SORT_RULE_MOVE: "nm:sort-rule/move",
    SMART_SORT_RULE_REORDER: "nm:sort-rule/reorder",
    SMART_SORT_RULE_RESET_DEFAULTS: "nm:sort-rule/resetDefaults",
    SMART_SORT_RULE_MATCH: "nm:sort-rule/match",
    /** YAML 导入导出走 main 进程系统对话框（替换式导入，D10）。 */
    SMART_SORT_RULE_YAML_EXPORT: "nm:sort-rule/yamlExport",
    SMART_SORT_RULE_YAML_IMPORT: "nm:sort-rule/yamlImport",

    SKILLS_LIST: "nm:skills/list",
    SKILLS_EFFECTIVE: "nm:skills/effective",
    SKILLS_READ: "nm:skills/read",
    SKILLS_WRITE: "nm:skills/write",
    SKILLS_TOGGLE: "nm:skills/toggle",
    SKILLS_DELETE: "nm:skills/delete",
    SKILLS_ASSERT_CREATE_NAME: "nm:skills/assert-create-name",
    SKILLS_UPDATE_INFO: "nm:skills/update-info",
    SKILLS_MOVE: "nm:skills/move",
    SKILLS_PREVIEW_ZIP: "nm:skills/preview-zip",
    SKILLS_IMPORT_ZIP: "nm:skills/import-zip",
    SKILLS_CREATE_DOC: "nm:skills/create-doc",

    COMPACTION_CONDITIONS_GET: "nm:compactionConditions/get",
    COMPACTION_CONDITIONS_SET: "nm:compactionConditions/set",

    BACKUP_EXPORT: "nm:backup/export",
    BACKUP_IMPORT: "nm:backup/import",

    DB_STATS: "nm:db/stats",
    DB_MAINTENANCE: "nm:db/maintenance",

    CLOUD_SYNC_GET_CONFIG: "nm:cloud-sync/getConfig",
    CLOUD_SYNC_SET_CONFIG: "nm:cloud-sync/setConfig",
    CLOUD_SYNC_SET_ENABLED: "nm:cloud-sync/setEnabled",
    CLOUD_SYNC_TEST_CONNECTION: "nm:cloud-sync/testConnection",
    CLOUD_SYNC_GET_LOCAL_STATUS: "nm:cloud-sync/getLocalStatus",
    CLOUD_SYNC_PULL: "nm:cloud-sync/pull",
    CLOUD_SYNC_PUSH: "nm:cloud-sync/push",

    SEARCH_GET_CONFIG: "nm:search/getConfig",
    SEARCH_SAVE_ENGINE_KEY: "nm:search/saveEngineKey",
    SEARCH_CLEAR_ENGINE_KEY: "nm:search/clearEngineKey",
    SEARCH_SET_ENGINE_ORDER: "nm:search/setEngineOrder",
    SEARCH_SET_ENABLED: "nm:search/setEnabled",
    SEARCH_SET_ENGINE_BASE_URL: "nm:search/setEngineBaseUrl",
    SEARCH_CREATE_CUSTOM_ENGINE: "nm:search/createCustomEngine",
    SEARCH_UPDATE_CUSTOM_ENGINE: "nm:search/updateCustomEngine",
    SEARCH_DELETE_CUSTOM_ENGINE: "nm:search/deleteCustomEngine",
    SEARCH_UPDATE_PRESET_OVERRIDE: "nm:search/updatePresetOverride",
    SEARCH_RESET_PRESET_OVERRIDE: "nm:search/resetPresetOverride",
    SEARCH_PARSE_CURL_IMPORT: "nm:search/parseCurlImport",

    MCP_LIST_SERVERS: "nm:mcp/listServers",
    MCP_SAVE_SERVER: "nm:mcp/saveServer",
    MCP_DELETE_SERVER: "nm:mcp/deleteServer",
    MCP_CONNECT: "nm:mcp/connect",
    MCP_SERVER_STATUSES: "nm:mcp/serverStatuses",
    MCP_CONNECT_UNCONNECTED: "nm:mcp/connectUnconnected",
    MCP_TOOL_LIST: "nm:mcp/toolList",
    MCP_SET_TOOL_DISABLED: "nm:mcp/setToolDisabled",
    MCP_OAUTH_START: "nm:mcp/oauthStart",
    MCP_OAUTH_STATUSES: "nm:mcp/oauthStatuses",

    SHELL_MENU_POPUP: "nm:shell/menuPopup",
    SHELL_SET_TITLEBAR_THEME: "nm:shell/setTitleBarTheme",
    SHELL_OPEN_EXTERNAL: "nm:shell/openExternal",

    USAGE_STATS_QUERY: "nm:usageStats/query",

    APP_GET_INFO: "nm:app/getInfo",
    APP_CHECK_FOR_UPDATES: "nm:app/checkForUpdates",
} as const;

export type IpcChannel = (typeof IPC_CHANNELS)[keyof typeof IPC_CHANNELS];

export type IpcErrorPayload = {
    /** 取值空间收敛为 core 码表 key（ErrorKey）；旧 handler 私有短码已全部迁入码表。 */
    readonly code: ErrorKey;
    readonly message: string;
    /** revision 缺失需回补时，丢失快照的逻辑路径列表。 */
    readonly missingLogicalPaths?: readonly string[];
};

export type IpcResult<T> = { readonly ok: true; readonly data: T } | { readonly ok: false; readonly error: IpcErrorPayload };

type BootstrapStatusReady = {
    readonly ok: true;
    readonly status: "ready";
    readonly dbPath: string;
};

type BootstrapStatusFailed = {
    readonly ok: false;
    readonly error: IpcErrorPayload;
};

export type BootstrapStatusResponse = BootstrapStatusReady | BootstrapStatusFailed;

export type BootstrapRebootstrapResponse = BootstrapStatusResponse;

/** Serializable project row for renderer lists. */
export type ProjectDto = {
    readonly id: string;
    readonly name: string;
    readonly createdAtMs: number;
    readonly updatedAtMs: number;
};

/** Serializable session row for renderer lists. */
export type SessionDto = {
    readonly id: string;
    readonly projectId: string;
    readonly title: string | null;
    /** 父会话 id；task 工具派生的子会话挂主会话 id，顶层会话为 null。 */
    readonly parentSessionId: string | null;
    readonly createdAtMs: number;
    readonly updatedAtMs: number;
    /** 软删除标记；null = 在用。 */
    readonly deletedAtMs: number | null;
    /** 异步复制状态；null = 普通会话。 */
    readonly copyStatus: "copying" | "failed" | null;
    /** 占位会话的来源会话 id；仅 copyStatus 非空时有意义。 */
    readonly copySourceSessionId: string | null;
    /** 复制边界：只复制来源 seq <= 该值的消息。 */
    readonly copySourceSeq: number | null;
};

export type ScopeSnapshotDto = {
    readonly projectId: string | undefined;
    readonly sessionId: string | undefined;
};

export type ScopeSetProjectRequest = {
    readonly projectId: string;
};

export type ScopeSetSessionRequest = {
    readonly projectId: string;
    readonly sessionId: string;
};

export type ProjectCreateRequest = {
    readonly name: string;
};

export type ProjectRenameRequest = {
    readonly id: string;
    readonly name: string;
};

export type ProjectDeleteRequest = {
    readonly id: string;
};

/**
 * IPC 可序列化的 Agent 定义（与领域 AgentDefinition 同构的 plain object）。
 * 禁 class / Map / 函数 / 不可克隆句柄。
 */
export type AgentDefinitionPlain = {
    readonly name: string;
    readonly prompts: unknown;
    readonly model?: string;
    readonly runtime?: {
        readonly maxSteps?: number;
        readonly doomLoopThreshold?: number;
        readonly doomLoopCrossRoundWindow?: number;
    };
    readonly tools?: {
        readonly allow?: readonly string[];
        readonly deny?: readonly string[];
    };
};

export type SessionListByProjectRequest = {
    readonly projectId: string;
};

export type SessionCreateRequest = {
    readonly projectId: string;
    readonly title?: string | null;
};

export type SessionRenameRequest = {
    readonly id: string;
    readonly title: string;
};

export type SessionDeleteRequest = {
    readonly ids: readonly string[];
};

export type SessionGetComposerDraftRequest = {
    readonly sessionId: string;
};

export type SessionSetComposerDraftRequest = {
    readonly sessionId: string;
    /** 原始 JSON；null 清空列。 */
    readonly draftJson: string | null;
};

export type SessionProjectComposerStatusRequest = {
    readonly sessionId: string;
};

/**
 * 会话级智能体配置 wire 形态（与 core 的 SessionAgentConfig 同型，避免双向映射）。
 *
 * - `agentId`：固定到 registry 中的 agent，必填（会话始终独立持有，不再 follow workspace）。
 * - `modelId`：可选，覆盖 agent pin 的模型。
 */
export type SessionAgentConfigDto = {
    readonly agentId: string;
    readonly modelId?: string;
};

export type SessionSetAgentBindingRequest = {
    readonly sessionId: string;
    /**
   * `null` 表示将该会话的 agentId 同步为 workspace 当前 agent（作为该会话的新
   * 默认值）；会话始终持有 agentId，这不是解绑/回退，而是「同步到当前默认」。
   * 具体 id 直接写入会话。
   */
    readonly agentId: string | null;
};

export type SessionSetModelOverrideRequest = {
    readonly sessionId: string;
    /** `null` 表示清除模型覆盖；agentId 保持现状不动。 */
    readonly modelId: string | null;
};

export type AppUiGetRequest = {
    readonly key: string;
};

export type AppUiSetRequest = {
    readonly key: string;
    readonly value: string;
};

export type AppUiGetResponse = IpcResult<string | undefined>;

type AppGetInfoData = {
    readonly version: string;
    readonly platform: NodeJS.Platform;
    readonly name: string;
};

export type AppGetInfoResponse = IpcResult<AppGetInfoData>;

export type UpdateCheckStatus = "up-to-date" | "update-available";

export type UpdateCheckData = {
    readonly localVersion: string;
    readonly remoteVersion: string;
    readonly tagName: string;
    readonly releaseUrl: string;
    readonly releaseNotesExcerpt: string;
    readonly status: UpdateCheckStatus;
};

export type AppCheckForUpdatesResponse = IpcResult<UpdateCheckData>;

export type AppOpenExternalRequest = {
    readonly url: string;
};

/**
 * 统一路径模型（vfs-unified-path-rework）：全库只有一棵真实树，VFS IPC 请求
 * 直接携带树内绝对路径，不再有面板作用域枚举与 projectId/sessionId 维度。
 * 会话专用写入通道（userVfsTurn）由 main 侧按路径前缀
 * `/projects/{pid}/sessions/{sid}/` 自行判定。
 */
export type VfsReadRequest = {
    readonly path: string;
};

export type VfsWriteRequest = {
    readonly path: string;
    readonly content: string;
    /** 编辑器上次读盘快照，仅用于漂移诊断日志，不作 baseline。 */
    readonly lastKnownContent?: string | null;
};

export type VfsMkdirRequest = {
    readonly path: string;
};

export type VfsDeleteRequest = {
    readonly path: string;
    readonly recursive?: boolean;
};

export type VfsRenameRequest = {
    readonly oldPath: string;
    readonly newPath: string;
};

export type VfsZipRequest = {
    readonly confirmed?: boolean;
    /** 子树目标目录（绝对路径）；由调用方按所在面板映射，不再有「缺省 ≡ `/`」语义。 */
    readonly directoryPath: string;
    /** 保存框默认名覆盖（如技能导出 `{技能名}.zip`）；仅导出方向消费，导入忽略。 */
    readonly fileName?: string;
};

export type VfsZipExportResult = "saved" | "cancelled";
export type VfsZipImportResult = "imported" | "cancelled";

/** zipPick 结果：所选文件字节；null = 用户取消。 */
export type VfsZipPickResult = Uint8Array | null;

/** 字节导入请求：选文件（zipPick）与确认（Renderer 预检）已前置，不再弹框。 */
export type VfsZipBytesImportRequest = {
    readonly bytes: Uint8Array;
    readonly confirmed?: boolean;
    /** 子树目标目录（绝对路径，六个合法根之一或其子目录）。 */
    readonly directoryPath: string;
};

/** 角色卡导入请求：与 {@link VfsZipRequest} 同构（确认在 Renderer，选文件在 Main）。 */
export type VfsCharacterCardImportRequest = {
    readonly confirmed?: boolean;
    /** 子树目标目录（绝对路径，六个合法根之一或其子目录）。 */
    readonly directoryPath: string;
};

export type VfsCharacterCardImportResult = "imported" | "cancelled";

/**
 * filePick 结果：用户所选的本机绝对路径；null = 取消选择。
 *
 * 只回路径不读字节是刻意的（与 {@link VfsZipPickResult} 相反）：菜单侧单文件导入
 * 复用的是既有「本机路径批量 ingest」通道（needs_confirm 两段式协议），
 * 若在 Main 侧一次性端到端做掉，覆盖确认就会被迫重弹文件选择框。
 */
export type VfsFilePickResult = string | null;

/**
 * 单文件导出请求。
 *
 * `logicalPath` 必须是**单个文件**逻辑路径：Main 侧据此 `planBatchExport`，
 * 并硬校验 plan.files.length === 1（传目录会递归整棵子树且不报错）。
 */
export type VfsFileExportRequest = {
    readonly logicalPath: string;
};

/** 与 {@link VfsZipExportResult} 同构，便于 Renderer 共用 toast 分支。 */
export type VfsFileExportResult = "saved" | "cancelled";

type VfsBatchConflictDto = {
    readonly logicalPath: string;
    readonly reason: "exists";
};

export type VfsBatchApplyReportDto = {
    readonly written: readonly string[];
    readonly skipped: readonly string[];
    readonly failed: ReadonlyArray<{
        readonly path: string;
        readonly message: string;
    }>;
};

export type VfsBatchIngestFromPathsRequest = {
    readonly targetDir: string;
    readonly hostPaths: readonly string[];
    readonly overwriteConfirmed?: boolean;
};

export type VfsBatchIngestFromPathsResult =
    | {
            readonly status: "needs_confirm";
            readonly conflicts: readonly VfsBatchConflictDto[];
            readonly skippedBinary: readonly string[];
        }
    | {
            readonly status: "applied";
            readonly report: VfsBatchApplyReportDto;
            readonly skippedBinary: readonly string[];
        };

export type VfsBatchExportStageRequest = {
    readonly logicalPaths: readonly string[];
};

/**
 * 一条被跳过的批量导出项（不丢数据、只报告）。
 *
 * 形状与 core 的 `BatchExportSkip`（`@novel-master/core/service/vfs`）逐字段一致。
 * 这里**刻意不 import core 的类型**：本文件是「零 import 的可序列化 DTO 面」，
 * 跨包 import 会把 DTO 面绑进 core 的编译面。本地复刻形状的代价是 core 改字段时
 * 要手工同步一次，故 JSDoc 显式点名两处必须一起看。
 */
export type VfsBatchExportSkippedDto = {
    /** 被跳过的逻辑路径（含 leading `/`） */
    readonly logicalPath: string;
    /** 跳过原因（当前仅 `DUPLICATE_RELATIVE_PATH`） */
    readonly reason: string;
};

export type VfsBatchExportStageResult = {
    readonly stagingRoot: string;
    /** 供 startDrag 的顶层绝对路径（文件或目录） */
    readonly filePaths: readonly string[];
    /**
   * 相对路径碰撞而被去重跳过的选中项（CS-08）。
   *
   * ⚠️ **可选字段**：`data` 走的是变量不是字面量，多余属性检查不触发；标成必填会
   *   让任何手写字面量（测试夹具等）报 TS2741，所以必须是可选。
   * ⚠️ **本期 renderer 不消费**（UI 呈现是 spec §12.5 第 3 条列出的债务池）。
   *   但它必须在这个类型面上存在：字段会随 IPC 悄悄过去，两端类型都看不见的话，
   *   将来接 UI 提示时必然漏改 `ipc-types.ts`——它在 `shared/` 下、离改动最远、
   *   最容易被忘。⚠️ 别看到「没人读」就当死字段删掉。
   */
    readonly skipped?: readonly VfsBatchExportSkippedDto[];
};

export type VfsBatchClearStagingRequest = {
    readonly stagingRoot: string;
};

export type VfsStartDragRequest = {
    readonly filePaths: readonly string[];
};

/** Main → renderer：startDrag 失败载荷（供 toast） */
export type VfsStartDragFailedPayload = {
    readonly message: string;
};

export type VfsReadResultDto = {
    readonly content: string;
    readonly version: number;
    readonly mtimeMs: number;
};

/**
 * 文件历史通道（变更点 36/37）：请求即树内绝对路径（统一路径模型无 scope 维度）。
 */
export type VfsFileHistoryListRequest = {
    readonly path: string;
};

/**
 * 一条文件历史展示条目。
 *
 * 形状与 core 的 `FileHistoryEntry`（`@novel-master/core/model/vfs`）逐字段一致，这里
 * 刻意不 import core 的类型（本文件是零 import 的可序列化 DTO 面）——core 改
 * 字段时两处要手工同步一次。`source` / `status` 与 core 的 `VfsRevisionSource` /
 * `VfsRevisionStatus` 联合同步；相邻同内容的合并已在 core 完成（组代表 = 组内
 * 最新版本，墓碑独立成条不合并），renderer 直接渲染。
 */
export type VfsFileHistoryEntryDto = {
    readonly version: number;
    readonly mtimeMs: number;
    readonly source: "agent" | "user" | "import" | "rename" | "rollback" | "restore" | "system";
    /** `deleted` = 删除墓碑（该时间点文件被删）；还原墓碑条目即恢复已删除文件。 */
    readonly status: "active" | "deleted";
    /** 组内含当前 head 版本（`isCurrent` 的区间判定在 core 侧完成）。 */
    readonly isCurrent: boolean;
};

export type VfsFileHistoryListResult = {
    readonly path: string;
    readonly entries: readonly VfsFileHistoryEntryDto[];
};

export type VfsFileHistoryRestoreRequest = {
    readonly path: string;
    /** 要还原到的版本号（可取自 {@link VfsFileHistoryEntryDto} 的 version）。 */
    readonly version: number;
};

/** 还原结果：还原动作本身作为一次新修改落库后的新 head 版本号。 */
export type VfsFileHistoryRestoreResult = {
    readonly restoredVersion: number;
};

/**
 * 路径根解析请求（vfs-path-interface §5.4）：界面按业务编号要根，不许自拼
 * `/projects/{pid}/…` 模板。`scope` 决定调 `VfsRoots` 哪个取根函数；参数不全报参数错误。
 */
export type VfsResolveRootScope = "projectWorkplace" | "sessionWorkplace" | "globalWorkplace" | "skills";

export type VfsResolveRootRequest = {
    readonly scope: VfsResolveRootScope;
    readonly projectId?: string;
    readonly sessionId?: string;
    readonly skillDomain?: "global" | "project";
};

export type VfsResolveRootResponse = {
    readonly rootPath: string;
};

/** `ipcVfsPath` 的六种操作（一个通道一个可判别联合，避免六个几乎一样的 IPC）。 */
export type VfsPathRequest =
    | { readonly op: "join"; readonly base: string; readonly segments: readonly string[] }
    | { readonly op: "relative"; readonly path: string; readonly relativeTo: string }
    | { readonly op: "basename"; readonly path: string }
    | { readonly op: "dirname"; readonly path: string }
    | { readonly op: "displayRelative"; readonly path: string }
    | { readonly op: "hasPrefix"; readonly path: string; readonly prefix: string };

/**
 * `ipcVfsPath` 响应：拼/换算/取名类返回 `{path}`（`displayRelative` 不属于任何
 * 业务根时 `{path: null}`，调用方退回显示文件名）；`hasPrefix` 返回
 * `{path: null, ok: 布尔}`。单一扁平形状（而非按 op 的联合）让 renderer 调用点
 * 按已知的 op 直取字段，不必每处写判别收窄。
 */
export type VfsPathResponse = {
    readonly path: string | null;
    /** 仅 `op: "hasPrefix"` 填：`path` 是否落在 `prefix` 之下（含相等）。 */
    readonly ok?: boolean;
};

/** 聊天链接目标探测请求：`target` 是界面已解析（补前导 `/`、消解 `.`/`..`）的树内相对目标。 */
export type VfsResolveChatLinkRequest = {
    readonly target: string;
    readonly projectId?: string;
    readonly sessionId?: string;
};

/** 探测结果：首个命中的绝对路径；候选根都不命中（目录算未命中）为 null。 */
export type VfsResolveChatLinkResponse = {
    readonly path: string;
} | null;

type WorkplaceRuleState = "rule_on" | "rule_off";

type WorkplaceInclusionMode = "auto" | "show" | "hide";

type WorkplaceDisplayState = "hidden" | "full" | "header" | "filename";

export type WorkplaceListRowDto =
    | {
            readonly kind: "dir";
            readonly path: string;
            readonly ruleState: WorkplaceRuleState;
            /** 展示名（物理树合成目录行的项目名/会话名）；未填充时用路径末段。 */
            readonly label?: string;
            /** 父目录绝对路径（main 用 Path.dirname 填；拖拽落点等渲染期同步消费用）。 */
            readonly parentPath: string;
            /** 相对面板根 `rootPath` 的展示相对路径（main 填，仅展示不许当路径用）。 */
            readonly relativePath: string;
        }
    | {
            readonly kind: "file";
            readonly path: string;
            /** 文件名（main 用 Path.basename 填；渲染期直接显示，不再自己截取）。 */
            readonly name: string;
            /** 父目录绝对路径（main 用 Path.dirname 填；拖拽落点等渲染期同步消费用）。 */
            readonly parentPath: string;
            /** 相对面板根 `rootPath` 的展示相对路径（main 填，仅展示不许当路径用）。 */
            readonly relativePath: string;
            readonly inclusionMode: WorkplaceInclusionMode;
            readonly displayState: WorkplaceDisplayState;
        };

/**
 * 工作区面板列表请求：`rootPath` 是面板绑定的子树根绝对路径（`/` = 全库文件
 * 浏览器、`/projects/{pid}/sessions/{sid}/workplace` = 会话工作区）。
 */
export type WorkplaceBuildListRowsRequest = {
    readonly rootPath: string;
};

export type WorkplaceEntryRuleTypes = VfsEntryRule;

export type WorkplaceUpdateRuleRequest = {
    readonly rootPath: string;
    readonly path: string;
    readonly rule: WorkplaceEntryRuleTypes;
};

export type WorkplaceGetRuleRequest = {
    readonly path: string;
};

export type WorkplaceGetRuleResponse = {
    readonly rule: WorkplaceEntryRuleTypes;
};

export type WorkplaceCycleInclusionRequest = {
    readonly rootPath: string;
    readonly path: string;
};

export type WorkplaceToggleDirRuleRequest = {
    readonly rootPath: string;
    readonly path: string;
};

export type WorkplaceCycleInclusionResponse = {
    readonly inclusionMode: WorkplaceInclusionMode;
};

export type WorkplaceToggleDirRuleResponse = {
    readonly enabled: boolean;
};

export type VfsMoveBatchRequest = {
    readonly targetDir: string;
    readonly sourcePaths: readonly string[];
};

export type VfsMoveBatchResponse = {
    readonly moved: number;
    readonly skipped: number;
};

export type SessionFsRollbackRequest = {
    readonly projectId: string;
    readonly sessionId: string;
    readonly messageId: string;
    /** R20 锚点角色（rollbackWithDraft）：rewind 清空该会话批注草稿、undo-send 从附件恢复。 */
    readonly mode: "rewind" | "undo-send";
    /** 为 true 时仅截断消息，不恢复工作区文件。 */
    readonly skipVfsReconcile?: boolean;
};

/** formatToken：`@路径` token 的展示格式化（composer 输入回显，边界①展示格式化留前端通道）。 */
export type MessagesFormatTokenRequest = {
    readonly path: string;
    readonly isDir: boolean;
};

export type SessionPullTemplateRequest = {
    readonly sessionId: string;
};

/** 推送：用当前聊天工作区整树覆盖项目工作区（模板母本）。 */
export type SessionPushTemplateRequest = {
    readonly sessionId: string;
};

export type MessagesListRequest = {
    readonly sessionId: string;
};

export type ContentBlockDto =
    | { readonly type: "text"; readonly text: string }
    | { readonly type: "thinking"; readonly text: string }
    | {
            readonly type: "tool_use";
            readonly id: string;
            readonly name: string;
            readonly input: Record<string, unknown>;
        }
    | {
            readonly type: "tool_result";
            readonly toolUseId: string;
            readonly content: string;
            readonly ok?: boolean;
            readonly summary?: string;
            /**
       * UI-only 旁路字段：task 工具携带 `subagentSessionId` 供卡片跳转子会话；
       * skill 携带 `skillRef`（read 由工具输出解析透传，write/edit 由输入侧解析）。
       */
            readonly meta?: {
                readonly subagentSessionId?: string;
                readonly skillRef?: {
                    readonly domain: "global" | "project";
                    readonly projectId?: string;
                    readonly name: string;
                };
            };
        };

/** 会话消息 synthetic 元数据（对应 core `MessageMetadata`）。 */
type MessageMetadataDto = {
    readonly source?: "user";
    readonly actor?: "user";
    readonly synthetic?: boolean;
    readonly kind?: string;
    readonly toolInputCompressed?: boolean;
};

export type ChatMessageDto = {
    readonly id: string;
    readonly sessionId: string;
    readonly role: string;
    readonly hidden: boolean;
    readonly seq: number;
    readonly createdAtMs: number;
    readonly bodyText: string;
    readonly contentBlocks: readonly ContentBlockDto[];
    /** synthetic 识别（VFS UA 折叠等）；无则 undefined。 */
    readonly metadata?: MessageMetadataDto;
    /** 结构化附件；与 Core `ChatMessageData.attachments` 对齐。 */
    readonly attachments?: readonly MessageAttachmentDto[];
};

export type MessagesAppendRequest = {
    readonly sessionId: string;
    readonly role: "user" | "assistant" | "system";
    readonly text: string;
};

export type MessagesEditRequest = {
    readonly messageId: string;
    readonly text: string;
};

export type MessagesHideRequest = {
    readonly messageId: string;
};

export type MessagesShowRequest = {
    readonly messageId: string;
};

export type MessagesHideRangeRequest = {
    readonly sessionId: string;
    readonly fromSeq: number;
    readonly toSeq: number;
};

export type MessagesShowRangeRequest = {
    readonly sessionId: string;
    readonly fromSeq: number;
    readonly toSeq: number;
};

/** 批量删 / tail 截断：保留 seq ≤ afterSeq 的消息。 */
export type MessagesTruncateAfterRequest = {
    readonly projectId: string;
    readonly sessionId: string;
    readonly afterSeq: number;
};

export type MessagesDeleteRequest = {
    readonly messageId: string;
};

export type MessagesForkRequest = {
    readonly sessionId: string;
    readonly messageId: string;
};

export type MessagesSetFloorPayload = {
    readonly projectId: string;
    readonly sessionId: string;
    readonly messageId: string;
};

export type MessagesSetFloorResult = {
    readonly hiddenCount: number;
    readonly shownCount: number;
};

// —— composer 零件端点（spec §2.3 chat 行；main 侧一行转调核心 ChatParts / ChatAttachmentScanService）——

/** composerQuery：光标处未完成的 `@…`/`$…` 查询；trigger 缺省由核心按前缀字符自识别。 */
export type MessagesComposerQueryRequest = {
    readonly text: string;
    readonly cursor: number;
    readonly trigger?: "@" | "$";
};

/** composerReplace：用完整 token 替换 `[start, cursor)`，末尾补空格（若尚无）。 */
export type MessagesComposerReplaceRequest = {
    readonly text: string;
    readonly cursor: number;
    readonly start: number;
    readonly token: string;
};

/** tokensFromPicker：选择器多选 → 正文 token 列表（先 dir 后 file）。 */
export type MessagesTokensFromPickerRequest = {
    readonly selectedDirs: readonly string[];
    readonly selectedFiles: readonly string[];
};

/** partitionChips：拆成状态 / attach（attach 仅兼容旧数据过滤，UI 不再渲染）。 */
export type MessagesPartitionChipsRequest = {
    readonly attachments: readonly MessageAttachmentDto[];
};

/** sendIntent：发送门闩判定入参（与 core `ComposerSendIntentInput` 同构的 wire 形）。 */
export type MessagesSendIntentRequest = {
    readonly text: string;
    readonly canResumeWithoutInput: boolean;
    readonly hasAnnotateDrafts?: boolean;
    readonly hasModel?: boolean;
    readonly running?: boolean;
};

/** sendIntent 判定结果（与 core `ComposerSendIntent` 同构）。 */
export type MessagesSendIntentResult = {
    readonly hasSendable: boolean;
    readonly allowResumeWithoutInput: boolean;
    readonly attachOnly: readonly [];
    readonly sendDisabled: boolean;
};

/** scanForSend：发送链区间扫描编排（区间扫描 ∪ 掩码全量 → mergeByPath）。 */
export type MessagesScanForSendRequest = {
    readonly sessionId: string;
    readonly text: string;
    readonly confirmedRanges: readonly ComposerDraftTokenRange[];
};

/** scanForSend 结果：合并后的附件清单与排除区间（直接引用 core 形状）。 */
export type MessagesScanForSendResult = {
    readonly attachments: readonly MessageAttachment[];
    readonly excludedScanRanges: readonly ComposerDraftTokenRange[];
};

/** linkRoute：R9 链接点击意图三步（http 判定 → 识别 → 候选根探测）；编号层级缺省时按现行为跳过对应根。 */
export type MessagesLinkRouteRequest = {
    readonly target: string;
    readonly projectId?: string;
    readonly sessionId?: string;
};

/** skillToolRefs：skill 工具跳转三元组批量解析（与入参 tools 对位，无 ref 槽位为 null）。 */
export type MessagesSkillToolRefsRequest = {
    readonly tools: readonly { readonly name: string; readonly input: Record<string, unknown> | null }[];
    readonly projectId?: string;
};

/** toolCardPath：工具卡片 VFS 文件路径解析（read/write/edit 及 vfs.* 别名；无路径 data 为 null）。 */
export type MessagesToolCardPathRequest = {
    readonly toolName: string;
    readonly input: Record<string, unknown> | null;
};

/** rollbackConfirm：回滚确认 Alert 的 descriptor（primary / degraded / backfill）。 */
export type MessagesRollbackConfirmRequest = {
    readonly mode: "undo_send" | "rewind";
    readonly kind: "primary" | "degraded" | "backfill";
    readonly missingPaths?: readonly string[];
};

/** bodyText：从 content blocks 提取可读正文（跳过 thinking 块）。 */
export type MessagesBodyTextRequest = {
    readonly blocks: readonly ContentBlockDto[];
};

// —— composer 零件端点结束 ——

export type AgentRunRequest = {
    readonly projectId: string;
    readonly sessionId: string;
    readonly userContent: string;
    readonly stream?: boolean;
    readonly allowResumeWithoutInput?: boolean;
    /** Composer 附件；当前仅 `source===attach` 生效（Core 发送时再扫描合并 `@path`）。workplace/user_ops 为历史只读兼容。 */
    readonly attachments?: readonly MessageAttachmentDto[];
    /** 本轮未发送批注草稿；main 透传至 Core `AgentTurnService.run`。 */
    readonly annotateDrafts?: readonly AnnotateDraftDto[];
};

export type AgentAbortRequest = {
    readonly sessionId: string;
};

/**
 * `nm:run/abort` 请求体：`kind` 选择取消目标类别，`id` 是 renderer 生成的 runId
 * （models 用 providerId、sync 固定 "local"、compaction 用 sessionId）。
 * 未知 kind 由 handler 回 `IPC_INVALID_ABORT_TARGET`；id 不存在时静默 ok。
 */
export type RunAbortRequest = {
    readonly kind: "backup" | "dbmaint" | "stats" | "models" | "sync" | "compaction";
    readonly id: string;
};

export type RunAbortResponse = IpcResult<null>;

/**
 * renderer 查询某 session 是否有 in-flight run 的请求体；
 * main 侧转调 rt.agentTurn.isRunActive(sessionId)（R14：判活收核心 run 单元）。
 */
export type AgentRunIsActiveRequest = {
    readonly sessionId: string;
};

export type AgentResolveCurrentResponse = {
    readonly agentId: string | undefined;
    readonly agentName: string;
    readonly modelLabel: string;
    readonly hasDedicatedModel: boolean;
};

type AgentPickerRowDto = {
    readonly agentId: string;
    readonly label: string;
};

export type AgentListPickerResponse = {
    readonly rows: readonly AgentPickerRowDto[];
    readonly currentId: string | undefined;
};

export type AgentSetCurrentRequest = {
    readonly agentId: string;
};

type ModelPickerRowDto = {
    readonly savedModelId: string;
    readonly label: string;
};

/** 当前默认模型的展示信息：无论开关与否都解析 label 带回（rows 里只有启用的）。 */
export type ModelPickerCurrentDto = {
    readonly savedModelId: string;
    readonly label: string;
    readonly enabled: boolean;
};

export type ModelListPickerResponse = {
    readonly rows: readonly ModelPickerRowDto[];
    readonly currentId: string | undefined;
    /** currentId 对应模型查不到（悬空指针）时省略；enabled=false 即「已关闭」。 */
    readonly currentModel?: ModelPickerCurrentDto;
};

export type ModelSetCurrentRequest = {
    readonly savedModelId: string;
};

export type PromptScopeRequest = {
    readonly projectId: string;
    readonly sessionId: string;
};

/**
 * 工具组卡状态（线上口径）：`ok` 成功 / `error` 失败（显式 `ok:false` 或 legacy
 * `Error:` 前缀）/ `lost` 悬挂未回结果。
 *
 * 形状与 core 的 `PromptToolGroupStatus` 逐值一致。
 */
export type PromptToolGroupStatusDto = "ok" | "error" | "lost";

/**
 * 工具组卡的 result 格；`null` 表示悬挂 use（丢失占位，槽位保留）。
 *
 * 形状与 core 的 `PromptToolGroupResultData` 逐字段一致。
 */
type PromptToolGroupResultDto = {
    readonly toolUseId: string;
    readonly ok: boolean;
    /**
   * 结果正文 —— **显示层口径（已剥行号）**。wire parity 的带行号原文在 core
   * `PromptPreviewTurn.items` / `.body`，不经本 DTO 下发（`PromptPreviewTurnDto`
   * 只有 cards，无 items/body 字段）。
   *
   * 剥的是 read / skill load 的 `padStart(6," ")` 右对齐行号（判据 `^ +\d+\|`）；
   * 形状与 core 的 `PromptToolGroupResultData` 逐字段一致。
   */
    readonly body: string;
};

/**
 * 工具调用组卡：一次 `tool_use` 一张，跨消息按 `toolUseId` 与 `tool_result` 配对。
 *
 * 形状与 core 的 `PromptToolGroupCardData` 逐字段一致。
 */
export type PromptToolGroupDto = {
    readonly type: "toolGroup";
    /** `group-${toolUseId}`，轮内唯一，React key 直接用它。 */
    readonly id: string;
    readonly toolName: string;
    /** 美化 JSON（`JSON.stringify(input, null, 2)`）；空 input 退化为 `[tool_use name=… id=…]` 单行。 */
    readonly inputJson: string;
    /**
   * 保结构截大 key 的预览形态（main 侧 `PromptPreviewTurns.formatToolUsePreviewJson` 算好下发，
   * renderer 只读不引 core 运行时）。全屏正文仍走 `inputJson` 原文。
   */
    readonly inputPreview: string;
    readonly result: PromptToolGroupResultDto | null;
    readonly status: PromptToolGroupStatusDto;
    /** 同一消息内多个 `tool_use`（并行调用徽标）。 */
    readonly parallel: boolean;
};

/**
 * 文本 / thinking 卡：正文即「发给模型（或预览开关打开时的思考块）」的形态。
 *
 * 形状与 core 的 `PromptTextCardData` 逐字段一致。
 */
export type PromptTextCardDto = {
    readonly type: "text" | "thinking";
    /** 独立命名空间 `card-${message.id}-${blockIndex}`（template 轮卡用段 id）；仅要求轮内唯一。 */
    readonly id: string;
    /** 展示标签用：user / assistant / template 段名。 */
    readonly role: string;
    /**
   * 卡片正文 —— 显示层口径：user 轮附件 action 块 `"content"` 值内的**转义行号已剥**。
   *
   * 其余情形（对话正文 / assistant 正文 / thinking）**一字不动**（不剥行号，避免误伤正文）。
   */
    readonly body: string;
};

/** workplace 单文件格（形状与 core 的 `PromptWorkplaceFileCardData` 逐字段一致）。 */
// nm-style: keep-public — prompt.ts 的 CORE_WORKPLACE_FILE_PARITY_CHECK 经 import() 类型查询消费（编译期字段对齐断言）
export type PromptWorkplaceFileDto = {
    /** VFS 逻辑路径（kkv 规则快照条目原值）。 */
    readonly path: string;
    /**
   * 块内正文 —— **显示层口径（已剥行号）**。wire parity 的带行号原文在 core
   * `PromptPreviewTurn.items` / `.body`，不经本 DTO 下发（`PromptPreviewTurnDto`
   * 只有 cards，无 items/body 字段）。
   *
   * 判据 `^\d+\|`（零前导空格），逐行至多剥一次；header 档为 front-matter 行，
   * 两个兜底（`（无 Front Matter）` / `（空 Front Matter）`）同形一并剥前缀。
   */
    readonly body: string;
    /** 展示档：full / filename / header（快照原值，非推断）。 */
    readonly display: "full" | "filename" | "header";
};

/**
 * workplace 组卡：常驻工作区段拆成的文件级二级卡（数据源 = kkv 规则快照
 * 源头直通，不从展示串反解）。
 */
export type PromptWorkplaceDto = {
    readonly type: "workplace";
    /** 段 id（`prompt-workplace`）。 */
    readonly id: string;
    readonly files: readonly PromptWorkplaceFileDto[];
};

/** 轮内有序卡片流（判别联合，discriminator = `type`）。 */
export type PromptTurnCardDto = PromptTextCardDto | PromptToolGroupDto | PromptWorkplaceDto;

/**
 * 提示词预览「轮」（prompt-rounds）：模板段各占一轮、真用户输入开新轮、
 * 其余消息段归入当前 assistant 轮。
 *
 * ## 体积策略（2026-10 起的口径，与旧策略**有意反转**）
 *
 * 全轮统一下发 `{id, kind, summaryText, metaText, cards}`，**不再按 kind 分叉**，
 * 也**不再下发 `body` / `items`**：
 *
 * - `cards` 是**唯一正文载体**——一份结构化数据同时喂「就地展开」与「全屏」两处
 *   渲染源。此前 `body` 与 `items` 并存才需要「assistant 轮只发 body、其余轮只发
 *   items」的三元分叉来压体积；而那份顾虑（body 可达数百 KB、items 重复携带让
 *   payload 近似翻倍）的根因是**同一份正文被拆成两种粒度各下发一次**。
 *   cards 把正文按块序拆成结构化单元后，单份下发即可，旧顾虑自然消失。
 * - `items` 退役：它是 core 的 CLI parity 冻结面（段集合/段序一字不动，见
 *   `PromptPreviewTurn.items`），**只服务于 CLI 序列化契约**，不是好的渲染源——
 *   段序是 parity 的副产物（合并的 tool 段恒在消息首位），与因果序不符。
 *   renderer 要的因果序由 `cards` 提供。
 * - `body` 退役：它是同轮 items 的 `[段名]\n正文` 拼接版，信息量被 cards 完全覆盖，
 *   且拼接本身要在 main 侧对每轮做一次无谓的字符串拼接。
 * - `summary` 退役：旧摘要是 `文本首行 · 工具调用 X 次 · Y 字` 的**拼串**，
 *   消费方只能整段显示。新 `summaryText`（单行语义摘要，限 70 字）与 `metaText`
 *   （计数行）由 core 分别计算，UI 各自决定怎么排版，不再被迫拆串。
 */
export type PromptPreviewTurnDto = {
    readonly id: string;
    /** 轮的消息 role（用户拍板：合成段按真实消息 role 归轮，无 template 特殊分类）。 */
    readonly kind: "system" | "user" | "assistant";
    /** 真摘要：单行语义（>70 字截断，三类轮统一）。 */
    readonly summaryText: string;
    /** 计数行：字数 / 工具调用次数 / 失败丢失计数 / 附件计数。 */
    readonly metaText: string;
    /** 有序卡片流，顺序=消息块序重建的因果序（与 core 的 items 段序无关）。 */
    readonly cards: readonly PromptTurnCardDto[];
};

export type PromptAgentMetaResponse = {
    readonly source: "session" | "none";
    readonly agentId?: string;
    readonly agentName: string;
    readonly modelLabel: string;
    readonly hasDedicatedModel: boolean;
    /**
   * 模型来源优先级链（项目智能体已下线，会话始终走 session 级）：
   * - `agent-pin`：agent definition 自带 model，压制 session 覆盖。
   * - `session`：会话级 modelId（agent 无 pin 时生效）。
   * `source: 'none'` 时省略。
   */
    readonly modelSource?: "agent-pin" | "session";
    /** 模型已关闭或不存在（悬空引用）时 true；未绑模型时省略。 */
    readonly modelDisabled?: boolean;
};

/** Structured chat context usage for workspace footer (prototype token bar). */
export type PromptChatTokenStatsResponse = {
    readonly tokenCount: number;
    readonly contextWindow?: number;
    readonly pct?: number;
    readonly estimated: boolean;
    readonly counterKind: string;
    /**
   * 占用值的来源两态（label 拼装的输入之一，由 main 经 core 的
   * `formatTokenSourceBadge` 消费）：
   * - `api`：上次 completed run 的 `usage.prompt_tokens`（精确，记号「远程 =」）；
   * - `local`：本地 tokenizer 计数（记号按 counterKind/estimated 落家族名 = 或 gpt ≈）。
   * 与 `counterKind`（分词器维度）分开：api 命中时 counterKind 固定 `api`。
   */
    readonly source: "api" | "local";
    /**
   * main 拼好的完整占用标签（core `formatContextUsageLabel` 单源产出）：
   * 有窗口 `{mark} {connector} {cur} / {cw} ({pct}%)`（如 `远程 = 24k / 128k (19%)`），
   * 无窗口 `{mark} {connector} {X} tokens`（如 `gpt ≈ 2.3k tokens`）。
   * renderer 纯渲染本字段，不再本地拼装（X1：renderer 不能 import core）。
   */
    readonly label: string;
};

/** Token 用量统计：时间范围（本地自然日闭区间 `YYYY-MM-DD`，双端含；结构等效 core 的 UsageStatsRange，独立定义以免 renderer 引 core）。 */
type UsageStatsRangeDto = {
    readonly fromDay: string;
    readonly toDay: string;
};

/**
 * Token 用量统计：筛选条件（model 三态——undefined 全部 / null「其他」桶 / 字符串指定模型）。
 * range 可选：缺省语义按 kind 分级——summary/models/modelBreakdown/requests 不限时间
 * （全历史），daily 必填。range 存在时 handler 先行校验格式（含 02-30 溢出）与
 * fromDay ≤ toDay（validateRangeDto）；daily 缺 range 由 core 抛 CHAT_INVALID_ARGUMENT
 * （日桶序列需要界）。
 */
export type UsageStatsFilterDto = {
    readonly range?: UsageStatsRangeDto;
    readonly model?: string | null;
};

/** 范围内汇总（命中率由展示层用 cacheReadTokens / billedInputTokens 计算）。 */
export type UsageStatsSummaryDto = {
    readonly calls: number;
    readonly promptTokens: number;
    readonly completionTokens: number;
    readonly totalTokens: number;
    readonly cacheReadTokens: number;
    readonly cacheCreationTokens: number;
    /** 计费口径全部输入：anthropic 行为 prompt + cache_read + cache_creation，其余协议为 prompt。 */
    readonly billedInputTokens: number;
    /**
   * 平均首字延迟（ms）：AVG(first_token_ms)，非流式请求按完成时刻计
   * （first=duration）会计入；存量数据全 NULL 时为 null（UI 空态依据）。
   */
    readonly avgFirstTokenMs: number | null;
    /**
   * 平均 token 速率（tokens/s）：SUM(completion_tokens) ÷
   * SUM(duration_ms − first_token_ms) / 1000 的加权口径，仅统计两列非
   * NULL 且 duration > first 的行；无有效行为 null。
   */
    readonly avgTokensPerSecond: number | null;
};

/** 天 / 小时桶（bucketStartMs 为桶起点，本地时区边界）。 */
export type UsageStatsBucketDto = {
    readonly bucketStartMs: number;
    readonly calls: number;
    readonly promptTokens: number;
    readonly completionTokens: number;
    readonly cacheReadTokens: number;
    readonly cacheCreationTokens: number;
    readonly billedInputTokens: number;
    /** 桶内平均首字延迟（ms）；无有效行为 null（口径同 UsageStatsSummaryDto）。 */
    readonly avgFirstTokenMs: number | null;
    /** 桶内平均 token 速率（tokens/s）；无有效行为 null（口径同 UsageStatsSummaryDto）。 */
    readonly avgTokensPerSecond: number | null;
};

/**
 * 分服务商×模型汇总行（core 的 provider×model 复合维度原样透出，不按 modelName 归并——
 * 饼图以 provider×model 为展示维度；providerId 为写入时快照，null 表示未记录的历史行；
 * modelName 为 null 表示该服务商下的「其他模型」桶）。
 */
export type UsageStatsModelRowDto = {
    readonly providerId: string | null;
    readonly modelName: string | null;
    readonly calls: number;
    readonly promptTokens: number;
    readonly completionTokens: number;
    readonly totalTokens: number;
    readonly cacheReadTokens: number;
    readonly billedInputTokens: number;
};

/** 请求流水行（一条 assistant 消息 = 一次 LLM 请求）。 */
export type UsageStatsRequestRowDto = {
    readonly createdAtMs: number;
    readonly modelName: string | null;
    readonly promptTokens: number;
    readonly completionTokens: number;
    readonly totalTokens: number;
    readonly cacheReadTokens: number | null;
    readonly cacheCreationTokens: number | null;
    readonly firstTokenMs: number | null;
    readonly durationMs: number | null;
};

/** 请求流水分页结果。 */
export type UsageStatsRequestPageDto = {
    readonly rows: UsageStatsRequestRowDto[];
    readonly total: number;
};

/**
 * 会话详情 · 最近一次请求（metric-detail-sheet 弹窗；cache 列 nullable——
 * OpenAI/Gemini 等协议无 cache_creation 概念，展示层出「—」）。
 */
type SessionUsageLastRequestDto = {
    readonly seq: number;
    readonly modelName: string | null;
    readonly provider: string | null;
    readonly promptTokens: number;
    readonly completionTokens: number;
    readonly cacheReadTokens: number | null;
    readonly cacheCreationTokens: number | null;
    readonly atMs: number;
};

/**
 * 会话详情 · 会话累计（**已移除**，2026-09-29 用户拍板）：曾为
 * `SessionUsageTotalsDto`（含隐藏消息的全量求和），随弹窗「累计输入/输出」
 * 两行一并删除——含 hidden 的累计对用户无意义。
 */

/**
 * 会话维度用量详情（指标条弹窗数据）。不含 contextUsage——「当前上下文
 * 占用」由 renderer 复用 drawer 同源的 PromptChatTokenStatsResponse 读数，
 * 不新增取数通路。不含会话累计输入/输出（2026-09-29 拍板移除）。
 */
export type SessionUsageDetailDto = {
    readonly last: SessionUsageLastRequestDto | null;
    /** 可见口径消息数（hidden 剔除，不筛角色）。 */
    readonly visibleMessageCount: number;
    /** 会话内 assistant 消息 tool_use 块总数（含隐藏行；会话 KKV 缓存优先）。 */
    readonly toolUseCount: number;
};

/** `nm:usageStats/query` 响应体：一次调用按 kind 分发（避免多个 channel）。 */
export type UsageStatsQueryResponse = UsageStatsSummaryDto | UsageStatsBucketDto[] | UsageStatsModelRowDto[] | UsageStatsRequestPageDto | SessionUsageDetailDto | string[];

/**
 * `nm:usageStats/query` 请求体（dayLocalDate 仅 kind='hourly'，offset/limit 仅
 * kind='requests'，sessionId 仅 kind='sessionDetail' 使用）。filter 为必填字段
 * 且 handler 对其它 kind 无条件访问 filter.range——sessionDetail 请求携带
 * `filter: {}` 空对象占位（handler 的该 case 不读 req.filter）。
 */
export type UsageStatsQueryRequest = {
    readonly kind: "summary" | "daily" | "hourly" | "models" | "modelBreakdown" | "requests" | "sessionDetail";
    readonly filter: UsageStatsFilterDto;
    readonly dayLocalDate?: string;
    readonly offset?: number;
    readonly limit?: number;
    /** kind='sessionDetail' 的目标会话 id。 */
    readonly sessionId?: string;
    /** renderer 生成的 runId；缺省时 handler 只建 scope + deadline，不注册进 abort registry。 */
    readonly runId?: string;
};

export type CompactionManualRequest = PromptScopeRequest;

export type AgentStreamEventPayload = {
    readonly type: string;
    readonly payload: unknown;
};

/** Main → renderer：core 项目 / 会话生命周期事件信封（payload 类型由 renderer 按事件常量收窄）。 */
export type CoreEventPayload = {
    readonly type: string;
    readonly payload: unknown;
};

/** Main 进程 agentActive refcount 推送给 renderer 的载荷。 */
export type AgentActivityPayload = {
    readonly active: boolean;
};

/**
 * Main 进程在 VFS / worktree 规则变更成功后推送给 renderer 的载荷：
 * 受影响目录的绝对路径集合（write/mkdir/delete 报单目录、rename 报新旧两个
 * 父目录、batchIngest 报涉及目录去重集合）；renderer 按「任一 changedDirs
 * 命中所关心子树前缀」匹配刷新。
 */
export type WorkspaceMutatedPayload = {
    readonly changedDirs: readonly string[];
};

/** 与 Core `MessageAttachmentAction` 对齐。 */
type MessageAttachmentActionDto = "delete" | "write" | "edit" | "mkdir" | "rename" | "move" | "workplaceChange" | "userAttach" | "annotate" | "skillAttach";

/** 与 Core `MessageAttachment` 对齐的 IPC DTO（renderer 不直接依赖 core）。 */
export type MessageAttachmentDto = {
    readonly name: string;
    readonly source: "workplace" | "attach" | "user_ops";
    readonly type: "text" | "image" | "dir";
    readonly content: string | null;
    readonly path?: string;
    /** skillAttach 专用：技能名（无 path，chip 文案以此为准）。 */
    readonly skillName?: string;
    /** 结构化 action；新写入应带；历史可缺省。 */
    readonly action?: MessageAttachmentActionDto;
};

/** 与 Core `AnnotateDraft` 对齐（App → main → AgentTurnService.run）。 */
type AnnotateDraftDto = {
    readonly id: string;
    readonly path: string;
    /** Recogito quote（划词原文）。 */
    readonly originalText: string;
    readonly userAnnotation: string;
    /**
   * MD 渲染正文 / Recogito 容器坐标系半开起点（UTF-16；`[renderStart, renderEnd)`）。
   * 新稿必写；缺省兼容仅有旧 VFS offset 的存量草稿。
   */
    readonly renderStart?: number;
    /** MD 渲染正文 / Recogito 容器坐标系半开终点（不含）。 */
    readonly renderEnd?: number;
    /**
   * 旧 VFS soft offset 起点（UTF-16；相对 VFS 全文；`[startOffset, endOffset)`）。
   * 非预览投影权威；缺省兼容旧草稿。
   */
    readonly startOffset?: number;
    /** 旧 VFS soft offset 终点（不含）；非预览投影权威。 */
    readonly endOffset?: number;
    /** 宽松窗口起始行（1-based，含）；由 offset 派生；非预览投影权威。 */
    readonly startLine?: number;
    /** 宽松窗口结束行（1-based，含）；非预览投影权威。 */
    readonly endLine?: number;
    /** 起始列（1-based，含）；缺省表示自行首；非预览投影权威。 */
    readonly startCol?: number;
    /** 结束列（1-based，含）；缺省表示至行尾；非预览投影权威。 */
    readonly endCol?: number;
};

/**
 * Composer 附件建议推送载荷。
 * 该通道已废止：workplace 差集不再推送（workplace 改走常驻前缀 S0，不再生成附件）。
 * 类型保留以兼容历史 IPC 读取；新代码不应再向 renderer 推送 workplace 差集。
 * 职责与 {@link WorkspaceMutatedPayload} 分离，禁止塞进 workspaceMutated。
 */
export type ComposerAttachmentsSuggestPayload = {
    readonly sessionId: string;
    readonly attachments: readonly MessageAttachmentDto[];
};

/** Main → renderer：用户消息 append 成功（清 annotate store）。 */
export type AgentUserMessageAppendedPayload = {
    readonly sessionId: string;
};

/**
 * Main → renderer：会话 prompt 占用读数的「第二相」推送。
 *
 * 读口是两阶段的（首帧 `preferEstimate` 廉价估算即回，后台再跑家族真分词器
 * 精确计数），第二相必须能主动送到 UI：手动压缩/置位/回滚这类**一次性**动作
 * 之后没有「下一次触发」再让 renderer 自己去问，旧设计只暖 L1 不推送，导致
 * chip 停在估算档 `gpt ≈`（用户实报「手动压缩后分词器变成 gpt 兜底」）。
 *
 * `stats` 恒为精确档（`estimated:false`，main 侧已过滤）——renderer 只在当前
 * 展示估算档时采纳，绝不回退/覆盖更新的读数。
 */
export type PromptChatTokenUpdatedPayload = {
    readonly sessionId: string;
    readonly stats: PromptChatTokenStatsResponse;
};

export type PreviewFileSelection = {
    readonly path: string;
    readonly name: string;
    /** 文件在工作区已不存在时为 true（VS Code 式删除态 tab） */
    readonly isDeleted?: boolean;
};

export type ProviderListItemDto = {
    readonly id: string;
    readonly displayName: string;
    readonly protocol: string;
    readonly baseUrl: string;
    readonly isBuiltin: boolean;
    readonly apiKeyStatus: "set" | "not set";
    readonly savedCount: number;
};

export type ProviderDetailDto = {
    readonly id: string;
    readonly displayName: string;
    readonly protocol: string;
    readonly baseUrl: string;
    readonly isBuiltin: boolean;
    readonly headers: Record<string, string>;
    /** 自定义参数：原样合并进请求体顶层，值任意 JSON。 */
    readonly bodyParams: Record<string, unknown>;
    readonly apiKeyStatus: "set" | "not set";
};

export type ProviderCreateRequest = {
    readonly protocol: "openai" | "anthropic" | "gemini";
    readonly baseUrl: string;
    /** 必填：服务商对人名称。 */
    readonly displayName: string;
    readonly apiKey: string;
    readonly headers?: Record<string, string>;
    readonly bodyParams?: Record<string, unknown>;
};

export type ProviderEditRequest = {
    readonly providerId: string;
    readonly protocol?: "openai" | "anthropic" | "gemini";
    readonly baseUrl?: string;
    /** 若出现则 trim 后必须非空。 */
    readonly displayName?: string;
    readonly apiKey?: string;
    readonly headers?: Record<string, string>;
    /** 显式空对象 {} 可清空（不传=保留原值）。 */
    readonly bodyParams?: Record<string, unknown>;
};

export type ProviderIdRequest = {
    readonly providerId: string;
};

export type ProviderModelSavedDto = {
    readonly id: string;
    readonly vendorModelId: string;
    readonly modelName: string;
    /** handler 派生：provider/modelName */
    readonly displayName: string;
    /** 启用/关闭开关（设备本地属性）：false = 可选列表不可见、执行路径报错，模型行保留可重开。 */
    readonly enabled: boolean;
};

export type ProviderModelSuggestionDto = {
    readonly vendorModelId: string;
    readonly displayName: string;
    readonly stale: boolean;
};

export type ProviderModelSavedDetailDto = {
    readonly id: string;
    readonly providerId: string;
    readonly vendorModelId: string;
    readonly modelName: string;
    readonly displayName: string;
    readonly settings: unknown;
    /** 独立 DTO 不继承 SavedDto，enabled 单独带（采样页状态标签消费）。 */
    readonly enabled: boolean;
    readonly createdAtMs: number;
    readonly updatedAtMs: number;
};

/** enabledOnly=true 转调 selectableList（可选列表），缺省=全量（管理列表）。 */
export type ProviderModelsSavedListRequest = ProviderIdRequest & {
    readonly enabledOnly?: boolean;
};

export type ProviderModelsSetEnabledRequest = {
    readonly savedModelId: string;
    readonly enabled: boolean;
};

export type ProviderModelsFetchRequest = ProviderIdRequest;

export type ProviderModelsSaveRequest = ProviderIdRequest & {
    readonly vendorModelId: string;
    readonly modelName?: string;
};

export type ProviderModelsDeleteSavedRequest = {
    readonly savedModelId: string;
    readonly providerId?: string;
};

export type ProviderModelsGetSavedRequest = {
    readonly savedModelId: string;
};

export type ProviderModelsEditSavedRequest = {
    readonly savedModelId: string;
    readonly modelName?: string;
};

export type ProviderModelsUpdateSettingsRequest = {
    readonly savedModelId: string;
    readonly contextWindowTokens?: number;
    readonly tokenCounterMode?: string;
    readonly sampling?: unknown;
    readonly thinkingLevel?: "off" | "low" | "medium" | "high";
};

export type ProviderModelsResetContextWindowRequest = {
    readonly savedModelId: string;
};

/** 存储配置失效摘要（列表/编辑 assess 结果）。 */
type StoredConfigInvalidDto = {
    readonly code: "outdated_version" | "broken_wire" | "removed_feature";
    readonly message: string;
    readonly storedSchemaVersion?: number;
};

/**
 * 与 core `StoredConfigHealth<T>` 同构的 IPC discriminated union。
 * `value` 须为可结构化克隆的 plain object。
 */
export type StoredConfigHealthDto<TValue extends object> = { readonly status: "valid"; readonly value: TValue } | ({ readonly status: "invalid" } & StoredConfigInvalidDto);

export type AgentRegistryListItemDto = {
    readonly agentId: string;
    readonly name: string;
    /**
   * 作用域（valid 行从定义带出；缺省 = 未填写 = 双 tab 均显示）。
   * invalid 行读不到定义，天然无该字段，同样按双侧显示。
   */
    readonly mode?: "primary" | "subagent" | "all";
    /**
   * 配置失效详情；有值表示该 Agent 须修复或删除。
   * @deprecated 兼容旧 UI，请改用 `invalid`
   */
    readonly decodeError?: string;
    readonly invalid?: StoredConfigInvalidDto;
};

/** createBlank 可选请求体：不传 / 缺省 mode = 现行为（落库不设 mode，向后兼容）。 */
export type AgentRegistryCreateBlankRequest = {
    readonly mode?: "primary" | "subagent" | "all";
};

export type AgentRegistryGetRequest = {
    readonly agentId: string;
};

/**
 * Agent get：main 侧 assess 后返回 health；附带原始 wire（invalid 时用于尽力读显示名）。
 */
export type AgentRegistryGetResponse = StoredConfigHealthDto<AgentDefinitionPlain> & {
    readonly wire: unknown;
};

export type AgentRegistryUpsertRequest = {
    readonly agentId: string;
    readonly definition: unknown;
};

/** 部分更新（RFC 7396）：patch 未提供的键保留，null 清除。 */
export type AgentRegistryUpdateRequest = {
    readonly agentId: string;
    readonly patch: unknown;
};

export type AgentRegistryDeleteRequest = {
    readonly agentId: string;
};

export type AgentYamlExportRequest = {
    readonly agentId: string;
};

export type AgentYamlImportRequest = {
    readonly agentId: string;
};

/** assessStoredConfig 请求体：原始 wire 或领域定义（core 服务成员双形态甄别）。 */
export type AgentRegistryAssessStoredConfigRequest = {
    readonly definition: unknown;
};

/** storedConfigLabels 端点的 descriptor 数据包（§一表 4：descriptor 原样出、两端自译）。
 * 服务成员返回值里的两个函数成员在此以数据形态承载：`invalidReason` 展平为三键
 * 映射（值取自同一组静态 descriptor）；`maxSteps(n)` 桌面零消费不外带。 */
export type StoredConfigLabelsDto = {
    readonly invalidReason: Readonly<Record<StoredConfigInvalidDto["code"], CoreDescriptorDto>>;
    readonly invalidTitle: CoreDescriptorDto;
    readonly reasonOutdatedVersion: CoreDescriptorDto;
    readonly reasonRemovedFeature: CoreDescriptorDto;
    readonly reasonBrokenWire: CoreDescriptorDto;
    readonly eventsRestoreAndSave: CoreDescriptorDto;
    readonly eventsClearAndSave: CoreDescriptorDto;
    readonly agentDelete: CoreDescriptorDto;
    readonly agentOverwriteDefault: CoreDescriptorDto;
    readonly agentBack: CoreDescriptorDto;
    readonly needsRepair: CoreDescriptorDto;
    readonly configInvalid: CoreDescriptorDto;
};

/** defaultDefinition 可选请求体：保留显示名（与「覆盖为默认模板」流程对齐）。 */
export type AgentRegistryDefaultDefinitionRequest = {
    readonly preservedName?: string;
};

/** validatePromptLayout 请求体：layout 即 wire 形态（plain object）。 */
export type AgentRegistryValidatePromptLayoutRequest = {
    readonly layout: AgentPromptLayout;
};

/**
 * 智能排序规则（与 core `SmartSortRule` 同构的 IPC DTO；renderer 不直接依赖 core）。
 */
/** 捕获数字三档（D13，与 core SmartSortCaptureKind 同构；renderer 经 shared 消费）。 */
export type SmartSortCaptureKindDto = "smart" | "fixed_min" | "fixed_max";
export type SmartSortRuleDto = {
    readonly ruleId: string;
    readonly name: string;
    readonly pattern: string;
    readonly flags: string;
    /** 捕获数字档位（D13，缺省 smart）。 */
    readonly captureKind: SmartSortCaptureKindDto;
    readonly description: string | null;
    readonly enabled: boolean;
    readonly sortOrder: number;
    readonly createdAtMs: number;
    readonly updatedAtMs: number;
};

export type SmartSortRuleCreateRequest = {
    readonly name: string;
    readonly pattern: string;
    readonly flags?: string;
    readonly captureKind?: SmartSortCaptureKindDto;
    readonly description?: string | null;
    readonly enabled?: boolean;
};

export type SmartSortRuleUpdateRequest = {
    readonly ruleId: string;
    readonly patch: {
        readonly name?: string;
        readonly pattern?: string;
        readonly flags?: string;
        readonly captureKind?: SmartSortCaptureKindDto;
        readonly description?: string | null;
        readonly enabled?: boolean;
    };
};

export type SmartSortRuleIdRequest = {
    readonly ruleId: string;
};

export type SmartSortRuleSetEnabledRequest = {
    readonly ruleId: string;
    readonly enabled: boolean;
};

export type SmartSortRuleSetEnabledBatchRequest = {
    readonly ruleIds: readonly string[];
    readonly enabled: boolean;
};

export type SmartSortRuleDeleteBatchRequest = {
    readonly ruleIds: readonly string[];
};

export type SmartSortRuleMoveRequest = {
    readonly ruleId: string;
    readonly to: "top" | "bottom" | "up" | "down" | { readonly index: number };
};

export type SmartSortRuleReorderRequest = {
    readonly orderedIds: readonly string[];
};

/** 编辑器正则匹配测试的单个匹配（index = 原文起始偏移，供高亮切分；
 *  groups 内 null = 捕获组未参与匹配，GUI 渲染 '-'；tuple = 提取元组
 *  展示文案，D13，null 显「无序号」）。 */
type SmartSortRuleMatchDto = {
    readonly text: string;
    readonly index: number;
    readonly groups: readonly (string | null)[];
    readonly tuple: string | null;
};

/** 正则匹配测试请求（fix ②：替代旧排序预览的 names + draftRules 语义；
 *  captureKind 缺省 smart，D13）。 */
export type SmartSortRuleMatchRequest = {
    readonly pattern: string;
    readonly flags: string;
    readonly text: string;
    readonly captureKind?: SmartSortCaptureKindDto;
};

/** 正则匹配测试结果：非法正则是合法测试结局（ok 分支内联错误文案，非 IPC 错误）。 */
export type SmartSortRuleMatchResultDto = { readonly ok: true; readonly matches: readonly SmartSortRuleMatchDto[] } | { readonly ok: false; readonly error: string };

export type SmartSortRuleYamlExportResult = "saved" | "cancelled";
export type SmartSortRuleYamlImportResult = "imported" | "cancelled";

/** 技能归属域（与 core `SkillDomain` 对齐；renderer 不直接依赖 core）。 */
export type SkillDomainDto = "global" | "project";

/** 技能定位引用（跳详情 / 卡片透传 / copy-delete 入参）。 */
export type SkillRefDto = {
    readonly domain: SkillDomainDto;
    /** project 域必带；global 域缺省。 */
    readonly projectId?: string;
    readonly name: string;
};

/** 技能清单条目（listSkills）：front matter 元数据 + 有效性 + 文件列表。 */
export type SkillListItemDto = {
    readonly name: string;
    /** 展示名（frontmatter displayName）；未写时为 null，界面回落 name。 */
    readonly displayName: string | null;
    readonly description: string | null;
    readonly domain: SkillDomainDto;
    readonly valid: boolean;
    readonly invalidReason?: string;
    /** 本范围内此技能是否启用（注册表 enabled；无行 = 启用），只看本范围行。 */
    readonly enabled: boolean;
    /** 相对技能目录的文件路径（含 SKILL.md，若有）。 */
    readonly files: readonly string[];
};

/** 合并视图条目（effectiveSkills）：同名项目副本覆盖 global、按「范围 + 名」判定关闭。 */
export type EffectiveSkillDto = {
    readonly name: string;
    /** 展示名（frontmatter displayName）；未写时为 null，界面回落 name。 */
    readonly displayName: string | null;
    readonly description: string | null;
    readonly domain: SkillDomainDto;
    /** project 副本覆盖同名 global 技能时为 true。 */
    readonly overridden: boolean;
    /** 命中本条目范围的关闭行时为 true（global 条目对全局/项目两份名单并查）。 */
    readonly disabled: boolean;
    /** 该名字命中全局关闭行；仅 global 条目有意义，project 条目恒为 false。 */
    readonly disabledByGlobal: boolean;
    readonly valid: boolean;
    readonly invalidReason?: string;
    /** valid && !disabled：计入索引 / `$` 候选 / 启用统计。 */
    readonly effective: boolean;
};

/** 清单查询域：global 全局域，或某个项目域。 */
export type SkillsListRequest = {
    readonly domain: SkillDomainDto;
    /** domain === 'project' 时必带。 */
    readonly projectId?: string;
};

export type SkillsEffectiveRequest = {
    readonly projectId: string;
};

/**
 * 读取技能文件。`domain` 缺省按生效副本解析（同名项目副本优先，
 * `projectId` 提供解析上下文）；显式传 domain 时读对应域原件。
 */
export type SkillsReadRequest = {
    readonly domain?: SkillDomainDto;
    readonly name: string;
    /** 相对技能目录，缺省 SKILL.md。 */
    readonly path?: string;
    readonly projectId?: string;
};

export type SkillsReadResponse = {
    /** 实际命中的域（生效副本解析后）。 */
    readonly domain: SkillDomainDto;
    readonly name: string;
    readonly path: string;
    readonly content: string;
    readonly version: number;
};

/** 写技能文件（整文件覆盖）；新建技能 = 写新目录的 SKILL.md。 */
export type SkillsWriteRequest = {
    /** 写入必须显式域（core 缺域报错）。 */
    readonly domain?: SkillDomainDto;
    readonly name: string;
    readonly path?: string;
    readonly content: string;
    readonly projectId?: string;
};

/** 技能启停（注册表 enabled 开关）：global 域关全局那份，project 域只写当前项目行。 */
export type SkillsToggleRequest = {
    readonly domain: SkillDomainDto;
    /** domain === 'project' 时必带；缺省/空串由 core 拒绝（SKILL_MISSING_PROJECT_ID）。 */
    readonly projectId?: string;
    readonly name: string;
    readonly disabled: boolean;
};

/**
 * 新建前保留名校验（ZIP 导入等不经 writeSkillFile 的新建通道落盘前调用，
 * D2② 门独立暴露）。名单外放行；名单内且该域目录不存在时拒绝（中文 message）。
 */
export type SkillsAssertCreateNameRequest = {
    /** 须显式域（project 域必带 projectId）。 */
    readonly domain: SkillDomainDto;
    readonly name: string;
    readonly projectId?: string;
};

export type SkillsDeleteRequest = SkillRefDto;

/**
 * 跨范围移动技能（全局 ↔ 项目、项目 A → 项目 B）：技能目录整体（含 SKILL.md
 * 与附属文件）搬到目标技能根下，名字不变；注册表行随迁（enabled 带过去，
 * 目标已有行时保留目标行）。单事务；目标已有同名目录拒
 * （SKILL_ALREADY_EXISTS，文案「目标范围已存在同名技能」）。
 */
export type SkillsMoveRequest = SkillRefDto & {
    /** 目标范围；project 域必带 projectId（缺省/空串由 core 拒绝）。 */
    readonly to: {
        readonly domain: SkillDomainDto;
        readonly projectId?: string;
    };
};

/**
 * 编辑技能信息（改名 + 展示名 + 描述同一提交）：单事务完成目录迁移 / front matter
 * 同步 / 负清单迁移；至少提交一项。
 */
export type SkillsUpdateInfoRequest = SkillRefDto & {
    /** 新技能名；缺省或与现名相同 = 不改名。 */
    readonly newName?: string;
    /** 新展示名（frontmatter displayName）；缺省表示不改。 */
    readonly displayName?: string;
    /** 新描述；缺省表示不改描述。 */
    readonly description?: string;
};

/**
 * 技能 zip 预检结果（desktop 本地声明，形状与 core api/model/skills 单源镜像；
 * `skillMd == null` 表示 zip 根缺少 SKILL.md）。
 */
export type SkillZipPreviewDto = {
    /** front matter 的 name（可空）。 */
    readonly name: string | null;
    /** front matter 的 description（可空）。 */
    readonly description: string | null;
    /** SKILL.md 全文（zip 根缺 SKILL.md 时为 null）。 */
    readonly skillMd: string | null;
    /** zip 内文件数（不含目录标记条目）。 */
    readonly fileCount: number;
    /** front matter 是否合法（供 UI 提示「将补全元数据」）。 */
    readonly valid: boolean;
};

/** 技能 zip 导入 / 新建落盘结果（与 VFS zip 导入 done 形态同构：写入 / 跳过计数）。 */
export type SkillImportOutcomeDto = {
    readonly written: number;
    readonly skipped: number;
};

/** 技能 zip 预检（只读，不落盘、不校验技能名合法性）。 */
export type SkillsPreviewZipRequest = {
    readonly bytes: Uint8Array;
};

/**
 * 技能 zip 导入创建（一次 IPC：域内查重 → 预检 → 保留名门 → 技能根 join →
 * zip 落盘 → front matter 重写，编排住 core importSkillZip）。desktop 不传
 * displayName——两端差异由参数承载。
 */
export type SkillsImportZipRequest = {
    readonly domain: SkillDomainDto;
    /** domain === 'project' 时必带；缺省/空串由 core 拒绝（SKILL_MISSING_PROJECT_ID）。 */
    readonly projectId?: string;
    readonly bytes: Uint8Array;
    readonly name: string;
    readonly description: string;
};

/**
 * 新建技能文档（一次 IPC：域内查重 → SKILL.md 模板落盘，编排住 core
 * createSkillDoc；bodyVariant 缺省 desktop，desktop 不传）。
 */
export type SkillsCreateDocRequest = {
    readonly domain: SkillDomainDto;
    /** domain === 'project' 时必带；缺省/空串由 core 拒绝（SKILL_MISSING_PROJECT_ID）。 */
    readonly projectId?: string;
    readonly name: string;
    readonly description: string;
};

export type CompactionConditionsDto = {
    readonly schemaVersion: number;
    readonly enabled: boolean;
    readonly tokenRatio?: number;
    readonly visibleFloor?: number;
    /** hide-message 起始深度（tail 0 = newest），缺省由 core 按 6 处理。 */
    readonly hideStartDepth?: number;
};

export type CompactionConditionsSetRequest = {
    readonly conditions: CompactionConditionsDto;
};

export type BackupExportResult = "saved" | "cancelled";
export type BackupImportResult = "imported" | "cancelled";

/** 数据库存储统计（文件体积由 main 侧 stat 提供，可回收量为 freelist 口径）。 */
export type DbStatsResult = {
    readonly fileBytes: number;
    readonly reclaimableBytes: number;
};

/** 数据清理（GC + checkpoint + VACUUM）前后库文件体积。 */
export type DbMaintenanceResult = {
    readonly beforeBytes: number;
    readonly afterBytes: number;
};

export type CloudSyncConfigDto = {
    readonly endpoint: string;
    readonly bucket: string;
    readonly region: string;
    readonly pathPrefix: string;
    readonly accessKeyId: string;
    readonly forcePathStyle: boolean;
    readonly deviceId: string;
    readonly deviceLabel: string;
    readonly hasSecretKey: boolean;
    readonly enabled: boolean;
};

export type CloudSyncSetConfigRequest = {
    readonly endpoint: string;
    readonly bucket: string;
    readonly region: string;
    readonly pathPrefix: string;
    readonly accessKeyId: string;
    readonly secretAccessKey?: string;
    readonly forcePathStyle: boolean;
    readonly deviceLabel?: string;
};

export type CloudSyncLocalStatusDto = {
    readonly configured: boolean;
    readonly deviceId?: string;
    readonly deviceLabel?: string;
    readonly lastSyncedRev: number;
    readonly remoteRev?: number;
    readonly lastPullAt?: string;
    readonly lastPushAt?: string;
    readonly lastPullResult?: string;
    readonly lastPushResult?: string;
    readonly suggestsPull: boolean;
    readonly syncBusy: boolean;
    readonly agentActive: boolean;
    /** 数据清理（VACUUM）进行中：期间禁用同步/导入导出等数据库操作。 */
    readonly maintenanceBusy: boolean;
};

export type CloudSyncPullResult = {
    readonly rev: number;
    /**
   * 本次拉取是否**换了本机数据库文件**（S-CS-01 换代路径）。
   *
   * ⚠️ 必填而非可选：`coordinator.pull()` 的返回类型里它就是必填
   *    （`CloudSyncPullOutcome.databaseReplaced`），`ALREADY_UP_TO_DATE` 的早退
   *    分支也显式补了 `false`。此前本类型只有 `rev` 一个字段，于是
   *    `apps/desktop/test/cloud-sync-pull-accounting.test.ts` 里三处读
   *    `data.databaseReplaced` 全靠运行时巧合通过、类型面零兜底（CR cloudsync
   *    P2-4）——有人哪天「修正」成本类型里的这个字段，测试照样绿。
   */
    readonly databaseReplaced: boolean;
};

export type CloudSyncPushRequest = {
    readonly forceOverwriteRemote?: boolean;
    /** renderer 生成的 runId；缺省时 handler 只建 scope + deadline，不注册进 abort registry。 */
    readonly runId?: string;
};

export type CloudSyncPushResult = {
    readonly rev: number;
};

/** 单引擎配置状态（形状同 core `SearchConfigPublic.engines` 项；不含 key 明文）。 */
export type SearchEngineStatusDto = {
    readonly id: string;
    readonly name: string;
    readonly enabled: boolean;
    readonly needsKey: boolean;
    readonly hasKey: boolean;
    readonly needsBaseUrl: boolean;
    readonly baseUrl?: string;
    readonly isCustom: boolean;
    /** 参数说明（合并覆盖后的生效模板；与描述快照同源）。 */
    readonly paramHint: string;
};

/** 搜索引擎配置读模型（形状同 core `SearchConfigPublic`；engines 按 engineOrderV2 序、含 DDG）。 */
export type SearchConfigDto = {
    readonly engines: readonly SearchEngineStatusDto[];
    readonly customEngines: readonly CustomEngineDef[];
    /** 预置模板覆盖状态回显（键=预置 id；true = 存在覆盖副本）。 */
    readonly presetOverrides: Readonly<Record<string, boolean>>;
    /** enabled ∩ 配置完整（= 串行链成员），按 engineOrderV2 序。 */
    readonly canRun: readonly string[];
};

export type SearchSaveEngineKeyRequest = {
    readonly engineId: string;
    readonly apiKey: string;
};

export type SearchClearEngineKeyRequest = {
    readonly engineId: string;
};

/** 开关引擎（只动 enabledEngines，与密钥解耦；未知 id 由 core 拒绝）。 */
export type SearchSetEnabledRequest = {
    readonly engineId: string;
    readonly enabled: boolean;
};

/** 引擎优先级顺序（动态已知 id 的不重复序列；core 内校验非法抛错）。 */
export type SearchSetEngineOrderRequest = {
    readonly engineOrder: readonly string[];
};

/** 实例地址保存（空串 = 清除；服务模板里引用 `{{baseUrl}}` 的引擎）。 */
export type SearchSetEngineBaseUrlRequest = {
    readonly engineId: string;
    readonly baseUrl: string;
};

/** 新建自定义引擎（id 由 renderer 生成 `custom:{8 位}`；key/baseUrl 拆分落库）。 */
export type SearchCreateCustomEngineRequest = {
    readonly def: CustomEngineDef;
    readonly apiKey?: string;
    readonly baseUrl?: string;
};

/** 更新自定义引擎（apiKey/baseUrl 缺省保留、空串清除、非空覆盖）。 */
export type SearchUpdateCustomEngineRequest = {
    readonly engineId: string;
    readonly name?: string;
    readonly template?: SearchEngineTemplate;
    readonly apiKey?: string;
    readonly baseUrl?: string;
};

export type SearchDeleteCustomEngineRequest = {
    readonly engineId: string;
};

/** 预置模板覆盖（浅合并且嵌套对象整体替换；core 内校验 + 明文检测）。 */
export type SearchUpdatePresetOverrideRequest = {
    readonly engineId: string;
    readonly patch: Partial<SearchEngineTemplate>;
};

export type SearchResetPresetOverrideRequest = {
    readonly engineId: string;
};

/** curl 导入解析请求（service-rules §一表 19：解析收 core 服务成员，纯函数无 runtime）。 */
export type SearchParseCurlImportRequest = {
    readonly text: string;
};

/** curl 解析草稿 DTO（与 core CurlCommandDraft 同构；renderer 不直接依赖 core）。 */
export type SearchCurlCommandDraftDto = {
    readonly method: "GET" | "POST";
    readonly url: string;
    /** 请求头；疑似密钥值已替换为 `{{apiKey}}`。 */
    readonly headers: Readonly<Record<string, string>>;
    /** 请求体原文（`-d` / `--data-raw`；疑似密钥值已替换为 `{{apiKey}}`）。 */
    readonly defaultBody?: string;
    /** 识别出的明文密钥值（保存时落 SKSP）。 */
    readonly apiKey?: string;
};

/** curl 解析失败载荷（key `error.tool.search_curl_parse_failed`，params 带英文 reason；与 core CurlParseError 同构）。 */
export type SearchCurlParseErrorDto = {
    readonly message: MessageLike;
};

/** 解析失败是合法测试结局（失败内联 data，同 SmartSortRuleMatchResultDto 先例，不升格 IPC 错误）。 */
export type SearchCurlImportResultDto =
    | { readonly ok: true; readonly draft: SearchCurlCommandDraftDto }
    | { readonly ok: false; readonly error: SearchCurlParseErrorDto };

// —— MCP 服务器配置（mcp-support Step 13/14；core 类型只做 type 引用，运行期纯 JSON 形状）——

/**
 * MCP 配置保存。create=true 走新建（id 撞名拒绝）；编辑带 previousId，previousId
 * 与 id 不同即换 ID（main 侧 core `McpServerRename` 编排：rename 并迁 SKSP 密钥到新 ref）。
 * bearerToken undefined=保留、空串=清除、非空=覆盖，与 search 密钥语义同口径。
 */
export type McpSaveServerRequest = {
    readonly id: string;
    readonly create?: boolean;
    readonly previousId?: string;
    readonly description: string;
    readonly transportType: McpTransportType;
    readonly url?: string;
    readonly timeoutMs?: number;
    readonly authType: McpAuthType;
    readonly enabled?: boolean;
    readonly bearerToken?: string;
};

export type McpDeleteServerRequest = {
    readonly serverId: string;
};

export type McpConnectRequest = {
    readonly serverId: string;
};

export type McpOAuthStartRequest = {
    readonly serverId: string;
};

/** 详情页「工具」卡的单行：缓存条目 + 禁用位（disabled 只读配置禁用表，缓存出口已滤掉被关工具）。 */
export type McpToolRowDto = {
    readonly toolName: string;
    readonly toolDescription?: string;
    readonly disabled: boolean;
};

/** 详情页工具清单请求（指定 server）。 */
export type McpToolListRequest = {
    readonly serverId: string;
};

/** 每工具启停写入（KKV `nm-mcp/disabledTools`；被关的工具下一次装配自然不注册，无需重连）。 */
export type McpSetToolDisabledRequest = {
    readonly serverId: string;
    readonly toolName: string;
    readonly disabled: boolean;
};

/** OAuth 授权状态（serverId → 是否已持 token）；只含 auth.type==="oauth" 的 server。 */
export type McpOAuthStatusesDto = Readonly<Record<string, boolean>>;

export type ShellMenuId = "file" | "edit" | "view" | "window" | "help";

export type ShellMenuPopupRequest = {
    readonly menuId: ShellMenuId;
    readonly x: number;
    readonly y: number;
};

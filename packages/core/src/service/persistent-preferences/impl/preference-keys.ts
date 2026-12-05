/**
 * Canonical `nm-preferences` key constants (single source of truth).
 *
 * @module service/persistent-preferences/impl/preference-keys
 */

/** KKV module for behavioral preferences. */
export const PREFERENCES_MODULE = "nm-preferences";

/** v2: LLM chat SSE streaming. */
export const PREF_KEY_CHAT_LLM_STREAM = "chat.llmStream";

/** v2: 子会话（subagent）流式输出（默认 true）。 */
export const PREF_KEY_CHAT_SUBAGENT_STREAM = "chat.subagentStream";

/** v2: 思考内容进入上下文（默认 false，对齐 impl getBooleanPref 第二参）。 */
export const PREF_KEY_CHAT_THINKING_CONTEXT = "chat.thinkingContext";

/** User VFS 统一 tool turn（默认 true）。关闭时回滚直写 VFS + 跳过 flush。 */
export const PREF_KEY_VFS_USER_VFS_UNIFIED_TOOL_TURN = "vfs.userVfsUnifiedToolTurn";

/**
 * VFS 版本保留上限：每个文件的「无引用版本」最多保留份数（version-cleanup 运行时
 * 读取，缺省/非法值回落 {@link VFS_VERSION_RETENTION_DEFAULT}）。
 *
 * 被检查点锚点引用的版本与当前版本不计入、永不因上限清理（PRD 已决）；两端设置
 * 入口（desktop IPC 数字槽 / mobile ProfileTab）归 Step 17。
 */
export const PREF_KEY_VFS_VERSION_RETENTION_LIMIT = "vfs.versionRetentionLimit";

/** {@link PREF_KEY_VFS_VERSION_RETENTION_LIMIT} 的缺省值（PRD 已决默认每文件 20 份）。 */
export const VFS_VERSION_RETENTION_DEFAULT = 20;

/**
 * {@link PREF_KEY_VFS_VERSION_RETENTION_LIMIT} 的统一读取口径：原始串 → 上限值。
 * 未设置（undefined）/ 非法值（非 ≥1 整数）一律回落默认 20——version-cleanup 与
 * 两端设置入口（desktop IPC 数字槽 / mobile ProfileTab）三处共用本函数，保证
 * 「设置行显示的值」与「清理实际生效的值」永不劈叉（变更点 41）。
 */
export const VfsVersionRetention = {
    parse: (raw: string | undefined): number => {
        if (raw == null) return VFS_VERSION_RETENTION_DEFAULT;
        const parsed = Number.parseInt(raw, 10);
        return Number.isInteger(parsed) && parsed >= 1 ? parsed : VFS_VERSION_RETENTION_DEFAULT;
    },
} as const;

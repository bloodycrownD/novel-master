/**
 * 内置文件工具的名称契约：注册名清单、legacy 名映射、突变集合与纯谓词。
 *
 * catalog / policy / 卡片解析 / 组件层策略共用，不依赖任何实现。
 *
 * @module domain/model/tool/file-tool-names
 */

/** Registered builtin file tool names (insertion order). */
export const FILE_TOOL_NAMES = ["read", "write", "edit", "fs", "glob", "grep"] as const;

/** nm-style: keep-public — 主入口 index.ts 再导出的工具名联合类型（FILE_TOOL_NAMES 元素），脚本不统计同文件泛型实参引用。 */
export type FileToolName = (typeof FILE_TOOL_NAMES)[number];

/** V1 文件工具名 → V2 替代写法提示（错误消息 / UI toast 共用，勿在调用点另抄一份）。 */
export const LEGACY_FILE_TOOL_HINTS: Readonly<Record<string, string>> = {
    replace: "edit",
    delete: "fs (rm / rm -r)",
    move: "fs (mv)",
    copy: "fs (cp / cp -r)",
    mkdir: "fs (mkdir)",
    list: "fs (ls / ls -r)",
};

/**
 * Tools that mutate session file content (checkpoint-eligible).
 *
 * nm-style: keep-public — 工具名契约集合：同文件谓词直接持有它，脚本不统计同文件 Set.has 引用；测试也直接锁集合内容。
 */
export const MUTATING_FILE_TOOL_NAMES = new Set<FileToolName>(["write", "edit", "fs"]);

/** Tools whose results can open a file in the workspace preview. */
export const FILE_OPEN_TOOL_NAMES = new Set<FileToolName>(["read", "write", "edit"]);

/** 工具名契约谓词（与常量集合同居：集合的知识只有这里读）。 */
export const FileToolNames = {
    /** Returns whether a tool name performs file mutations for checkpoint purposes. */
    isMutatingName(name: string): boolean {
        return MUTATING_FILE_TOOL_NAMES.has(name as FileToolName);
    },

    /** Maps legacy agent policy `vfs.read` → `read`. */
    normalizeAgentToolPolicyName(name: string): string {
        return name.startsWith("vfs.") ? name.slice(4) : name;
    },
} as const;

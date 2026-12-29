/**
 * 文件工具名的约定：当前六个名字、哪三个会改文件内容（记检查点用）、哪三个的结果能在界面点开预览。
 *
 * @module domain/model/tool/file-tool-names
 */

/** 当前六个文件工具的名字（注册序）。 */
export const FILE_TOOL_NAMES = ["read", "write", "edit", "fs", "glob", "grep"] as const;

/** 文件工具名（`FILE_TOOL_NAMES` 的元素）。 */
export type FileToolName = (typeof FILE_TOOL_NAMES)[number];

// nm-style: keep-public — 工具名契约集合：同文件类型直接引用它，脚本不统计；测试也直接锁集合内容。
/** 会改文件内容的三个工具：它们的调用要记检查点。 */
export const MUTATING_FILE_TOOL_NAMES = new Set<FileToolName>(["write", "edit", "fs"]);

/** 结果能在工作区预览里点开文件的两个…三个工具：read / write / edit。 */
export const FILE_OPEN_TOOL_NAMES = new Set<FileToolName>(["read", "write", "edit"]);

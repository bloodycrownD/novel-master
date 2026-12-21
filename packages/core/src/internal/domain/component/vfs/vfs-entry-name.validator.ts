/**
 * 条目名（文件 / 目录名）校验：文件树里名字规矩只有一套，所有会新建或改名条目的入口一视同仁。
 *
 * 取的是 Windows、安卓、Linux、macOS 都能原样落盘的交集（不可照搬 POSIX 可移植集，中文文件名是核心场景）：
 * - **拒绝**：控制字符与 NUL、纯空白名、首尾空格、结尾的点、`.` 与 `..`、
 *   以及 Windows 不让用的那几个符号 `* : " < > ? \`（安卓的部分存储层也拦它们）；
 * - **放行**：其余全部——中文、中间空格、括号、其他标点、emoji、全角字符等；
 * - `/` 由路径层处理（文件名语境不含）。
 *
 * @module internal/domain/component/vfs/vfs-entry-name.validator
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";

/** 所有校验口的失败载荷（`path` 为出错的那一段名字）。 */
type VfsInvalidNameError = AppError<"VFS_INVALID_NAME">;

/** C0（U+0000–U+001F，含 \n \r \t）、DEL（U+007F）与 C1（U+0080–U+009F）控制字符。 */
// 校验目的就是拒绝控制字符，正则必须字面包含它们
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f]/;

/** Windows 文件名里不让出现的符号。 */
const FORBIDDEN_SYMBOLS = /[*:"<>?\\]/;

/**
 * 单个名字的长度上限（字节）：安卓 / Linux / macOS 都是 255 字节，Windows 是 255 字符。
 * 按字节算是三者里最严的尺子，卡住它 Windows 自然也过得去。整条路径不限——限制只在导出落盘时才有意义，
 * 由导出那一步按目标平台检查。
 */
const MAX_NAME_BYTES = 255;

const nameEncoder = new TextEncoder();

export const VfsEntryNameValidator = {
    /**
     * 校验单个条目名（不含 `/` 的路径末段）。
     *
     * @remarks 拦所有会新建或改名条目的入口：用户 / 智能体显式创建、重命名、导入，一视同仁，
     * 不给哪条通道开「不校验」的口子。存量条目的读取与内容更新不受影响。
     * `String.prototype.trim` 同时覆盖半角与全角空白（U+3000 等），纯空白与首尾空白判断均以它为准。
     */
    // nm-style: keep-public — 条目名校验组件本体（文件树服务与文件树管理器都经它校验），校验规则是独立纯计算件。
    validate(name: string): Result<void, VfsInvalidNameError> {
        if (name === "." || name === "..") {
            return Result.err(new AppError("VFS_INVALID_NAME", { descriptor: { key: "error.vfs.invalid_name.dotdot" }, path: name }));
        }
        if (name.trim() === "") {
            return Result.err(new AppError("VFS_INVALID_NAME", { descriptor: { key: "error.vfs.invalid_name.blank" }, path: name }));
        }
        if (CONTROL_CHARS.test(name)) {
            return Result.err(new AppError("VFS_INVALID_NAME", { descriptor: { key: "error.vfs.invalid_name.control_chars" }, path: name }));
        }
        if (FORBIDDEN_SYMBOLS.test(name)) {
            return Result.err(new AppError("VFS_INVALID_NAME", { descriptor: { key: "error.vfs.invalid_name.forbidden_symbols" }, path: name }));
        }
        if (name !== name.trim()) {
            return Result.err(new AppError("VFS_INVALID_NAME", { descriptor: { key: "error.vfs.invalid_name.edge_spaces" }, path: name }));
        }
        if (name.endsWith(".")) {
            return Result.err(new AppError("VFS_INVALID_NAME", { descriptor: { key: "error.vfs.invalid_name.trailing_dot" }, path: name }));
        }
        if (nameEncoder.encode(name).length > MAX_NAME_BYTES) {
            return Result.err(new AppError("VFS_INVALID_NAME", { descriptor: { key: "error.vfs.invalid_name.too_long" }, path: name }));
        }
        return Result.ok(undefined);
    },

    /** 按段校验一条以 `/` 分隔的相对路径；任何一段不合法时返回那一段的 VFS_INVALID_NAME，空段跳过。 */
    validateRelativePath(relativePath: string): Result<void, VfsInvalidNameError> {
        for (const segment of relativePath.split("/")) {
            if (segment === "") {
                continue;
            }
            const result = VfsEntryNameValidator.validate(segment);
            if (!result.ok) {
                return result;
            }
        }
        return Result.ok(undefined);
    },

    /**
     * 创建/重命名入口的断言式校验：末段名不合法时返回 VFS_INVALID_NAME（path 是出错的那一段名）。
     *
     * 只在「新条目诞生」的时机调用（mkdir、write 创建分支、renamePath/renamePrefix
     * 的新路径）——存量条目的内容更新不重新审判名字（zip 导入的历史名可继续编辑）。
     */
    assertValid(normalizedPath: string): Result<void, VfsInvalidNameError> {
        const idx = normalizedPath.lastIndexOf("/");
        const name = idx === -1 ? normalizedPath : normalizedPath.slice(idx + 1) || "/";
        return VfsEntryNameValidator.validate(name);
    },
} as const;

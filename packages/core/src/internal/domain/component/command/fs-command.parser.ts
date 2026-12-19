/**
 * `fs` 内置工具的结构化参数解析与 fs 突变分类（纯段；单源）。
 *
 * WHY 结构化参数：命令行字符串 `split(/\s+/)` 解析会把含空格路径截断；
 * JSON 参数（`action` + 各字段）让路径可以是任意字符串，与 read/write/edit 风格一致。
 *
 * 跨工具调用分类（write / edit / fs / skill 的 dispatch）与命令执行段在
 * `domain/manager/tool/fs-command/fs-command`（引注入的 VfsManager 与 model/tool 工具名）。
 *
 * @module domain/component/command/fs-command.parser
 */

import type { VfsEntryKind } from "@/internal/domain/model/vfs/vfs-entry.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";

export type ParsedFsCommand =
    | { readonly kind: "rm"; readonly path: string; readonly recursive: boolean }
    | { readonly kind: "rmdir"; readonly path: string }
    | { readonly kind: "mv"; readonly from: string; readonly to: string }
    | { readonly kind: "mvBatch"; readonly paths: readonly string[]; readonly targetDir: string }
    | {
            readonly kind: "cp";
            readonly from: string;
            readonly to: string;
            readonly recursive: boolean;
        }
    | { readonly kind: "mkdir"; readonly path: string }
    | { readonly kind: "ls"; readonly dir: string; readonly recursive: boolean };

/** fs 命令或 tool 调用的分类结果。 */
export type FsCommandClassification = {
    /** 是否改变工作区可见 VFS 状态。 */
    readonly mutating: boolean;
    /** 涉及路径；非突变或无法解析时为 `null`。 */
    readonly paths: readonly string[] | null;
};

/**
 * `fs` 工具的结构化输入。
 *
 * - `action`：子命令；`ls` / `rm` / `rmdir` / `mv` / `cp` / `mkdir`。
 * - `path`：单路径类子命令（ls/rm/rmdir/mkdir）的目标路径。`ls` 省略时列根目录。
 * - `from` / `to`：`mv` / `cp` 的源与目标；`mv` 批量形态用 `paths` + `to`（目标目录）。
 * - `paths`：`mv` 批量移动的源路径列表。
 * - `recursive`：`ls` / `rm` / `cp` 的递归标记。
 */
export type FsToolInput = {
    readonly action?: string;
    readonly path?: string;
    readonly from?: string;
    readonly paths?: readonly string[];
    readonly to?: string;
    readonly recursive?: boolean;
};

/** fs `ls` 单行：只带 path 与 kind——条目上的 relativePath 等展示字段不进模型可见文本。 */
type FsLsEntry = {
    readonly path: string;
    readonly kind: VfsEntryKind;
};

type FsLsOutput = {
    readonly entries: readonly FsLsEntry[];
    readonly total: number;
    readonly truncated: boolean;
    readonly omitted?: number;
};

export type FsCommandResult = { readonly ok: true } | FsLsOutput;

export const FsCommandParser = {
    /**
   * 将结构化 {@link FsToolInput} 解析为 {@link ParsedFsCommand}。
   *
   * @remarks 已知失败走返回值通道（四期门⑦）：`action` 缺失 / 未知或必填字段
   * 为空时返回 `Result.err(INVALID_ARGUMENT)`；classify 层在调用前自行判空，
   * 工具闭包把 Err 交回 tool-runner 框架级统一收口。
   */
    parse(input: FsToolInput): Result<ParsedFsCommand, AppError> {
        const action = input.action;
        switch (action) {
            case "rm": {
                const path = FsCommandParser.requireField(input.path, "path");
                if (!path.ok) return Result.err(path.error);
                return Result.ok({ kind: "rm", path: path.value, recursive: input.recursive === true });
            }
            case "rmdir": {
                const path = FsCommandParser.requireField(input.path, "path");
                if (!path.ok) return Result.err(path.error);
                return Result.ok({ kind: "rmdir", path: path.value });
            }
            case "mv": {
                if (input.paths != null) {
                    if (Array.isArray(input.paths) && input.paths.length > 0) {
                        const paths: string[] = [];
                        for (const item of input.paths) {
                            const path = FsCommandParser.requireField(item, "paths[]");
                            if (!path.ok) return Result.err(path.error);
                            paths.push(path.value);
                        }
                        const to = FsCommandParser.requireField(input.to, "to");
                        if (!to.ok) return Result.err(to.error);
                        return Result.ok({ kind: "mvBatch", paths, targetDir: to.value });
                    }
                    return Result.err(new AppError("TOOL_INVALID_ARGUMENT", { toolName: "fs", detail: "Invalid fs command: paths must be a non-empty array" }));
                }
                const from = FsCommandParser.requireField(input.from, "from");
                if (!from.ok) return Result.err(from.error);
                const to = FsCommandParser.requireField(input.to, "to");
                if (!to.ok) return Result.err(to.error);
                return Result.ok({ kind: "mv", from: from.value, to: to.value });
            }
            case "cp": {
                const from = FsCommandParser.requireField(input.from, "from");
                if (!from.ok) return Result.err(from.error);
                const to = FsCommandParser.requireField(input.to, "to");
                if (!to.ok) return Result.err(to.error);
                return Result.ok({ kind: "cp", from: from.value, to: to.value, recursive: input.recursive === true });
            }
            case "mkdir": {
                const path = FsCommandParser.requireField(input.path, "path");
                if (!path.ok) return Result.err(path.error);
                return Result.ok({ kind: "mkdir", path: path.value });
            }
            case "ls": {
                const dir = typeof input.path === "string" && input.path !== "" ? input.path : "/";
                return Result.ok({ kind: "ls", dir, recursive: input.recursive === true });
            }
            default:
                return Result.err(new AppError("TOOL_INVALID_ARGUMENT", { toolName: "fs", detail: `Invalid fs command: ${typeof action === "string" && action !== "" ? `unknown action: ${action}` : "missing action"}` }));
        }
    },

    /**
   * 分类 fs 结构化 input。
   *
   * @remarks
   * - **无 action**（缺失或非字符串或空串）：`mutating=false`、`paths=null`（与 {@link FsCommandParser.isMutating}、runner 路径串行化一致）。
   * - **ls**：只读，`mutating=false`。
   * - **解析失败**：`mutating=true`、`paths=null`（checkpoint 保守策略；runner 不串行化未知路径）。
   */
    classify(input: unknown): FsCommandClassification {
        const action = (input as { action?: unknown } | null | undefined)?.action;
        if (typeof action !== "string" || action === "") {
            return { mutating: false, paths: null };
        }
        const parsed = FsCommandParser.parse(input as FsToolInput);
        if (!parsed.ok) {
            // 解析失败（缺必填字段 / 未知 action）：checkpoint 保守策略，runner 不串行化未知路径。
            return { mutating: true, paths: null };
        }
        switch (parsed.value.kind) {
            case "ls":
                return { mutating: false, paths: null };
            case "rm":
            case "rmdir":
            case "mkdir":
                return { mutating: true, paths: [parsed.value.path] };
            case "mv":
            case "cp":
                return { mutating: true, paths: [parsed.value.from, parsed.value.to] };
            case "mvBatch":
                return { mutating: true, paths: [...parsed.value.paths, parsed.value.targetDir] };
        }
    },

    requireField(value: string | undefined, field: string): Result<string, AppError> {
        if (typeof value !== "string" || value === "") {
            return Result.err(new AppError("TOOL_INVALID_ARGUMENT", { toolName: "fs", detail: `Invalid fs command: missing or empty ${field}` }));
        }
        return Result.ok(value);
    },
} as const;

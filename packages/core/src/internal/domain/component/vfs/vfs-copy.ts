/**
 * VFS path copy judgments (pure computation).
 *
 * 复制的判定件：源是文件还是目录树、目标树计划（目录链与逐文件重映射落点）。
 * 输入是调用方已经取回的读、列表结果这类普通数据，输出是要写的条目与错误——
 * 读、写、mkdir 这些异步步骤住调用它的管理器（fs-command.manager 的 cp 分支），
 * 本文件不收服务、没有任何返回 Promise 的成员。
 *
 * @module domain/component/vfs/vfs-copy
 */

import { Path } from "@/api/common/path.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import type { VfsListEntry } from "@/api/model/vfs/vfs-list-entry.js";
import type { VfsReadResult } from "@/api/model/vfs/vfs-reading.js";

/** 源形态决定：file 带已读内容（写目标即完成，源不删）；tree 交列表规划目录树复制。 */
export type CopySourcePlan = { readonly kind: "file"; readonly content: string } | { readonly kind: "tree" };

/** 目录树复制的目标计划：root 先建，源目录按路径长度升序重映射，文件逐个重映射落点。 */
export type CopyTreePlan = { readonly root: string; readonly dirs: string[]; readonly files: ReadonlyArray<{ readonly from: string; readonly to: string }> };

export const VfsCopy = {
    /**
   * 源形态判定（纯）：读得内容 → 文件复制（源永不删除）；NOT_FOUND / IS_DIRECTORY →
   * 目录树（交 recursive 列表规划，文件/目录区分口径与 VfsMove 的源形态判定一致）；
   * 其余路径错误透传。
   */
    // nm-style: keep-public — 拆层裁定（2026-12-13）：源形态判定是纯计算、住组件层，唯一生产调用方是 fs-command.manager 的取数壳，内联会把判定折回 IO 编排、组件层清空，违背本轮验收标准（与同文件 planTree / checkTarget 同一拍板）。
    classifySource(existing: Result<VfsReadResult, AppError>): Result<CopySourcePlan, AppError> {
        if (existing.ok) return Result.ok({ kind: "file", content: existing.value.content });
        if (existing.error.key !== "VFS_NOT_FOUND" && existing.error.key !== "VFS_IS_DIRECTORY") return Result.err(existing.error);
        return Result.ok({ kind: "tree" });
    },

    /**
   * 目录树复制计划（纯）：源列表为空且无目录行 → NOT_FOUND；非 recursive →
   * IS_DIRECTORY（目录复制必须显式 recursive）；否则返回目标目录链与逐文件重映射
   * 落点，mkdir 与读＋写由调用方按计划执行。
   */
    // nm-style: keep-public — 拆层裁定（2026-12-13）：复制计划（空源 NOT_FOUND、recursive 闸门、目录/文件重映射）是纯计算、住组件层；唯一生产调用方是 fs-command.manager 的取数壳，内联会把判定折回 IO 编排、组件层清空，违背本轮验收标准。
    planTree(listed: Result<VfsListEntry[], AppError>, from: string, to: string, recursive: boolean): Result<CopyTreePlan, AppError> {
        const oldDir = Path.stripTrailingSlash(from);
        if (!listed.ok) return Result.err(listed.error);
        const entries = listed.value;
        const hasDirRow = entries.some((e) => e.kind === "directory" && e.path === oldDir);
        if (entries.length === 0 && !hasDirRow) {
            return Result.err(new AppError("VFS_NOT_FOUND", { detail: `Path not found: ${from}`, path: from }));
        }
        if (!recursive) {
            return Result.err(new AppError("VFS_IS_DIRECTORY", { detail: `Directory copy requires recursive: true: ${from}`, path: from }));
        }
        const newDir = Path.stripTrailingSlash(to);
        const dirs = entries.filter((e) => e.kind === "directory").sort((a, b) => a.path.length - b.path.length).map((e) => Path.remapUnderDir(e.path, oldDir, newDir));
        const files = entries.filter((e) => e.kind === "file").map((e) => ({ from: e.path, to: Path.remapUnderDir(e.path, oldDir, newDir) }));
        return Result.ok({ root: newDir, dirs, files });
    },
} as const;

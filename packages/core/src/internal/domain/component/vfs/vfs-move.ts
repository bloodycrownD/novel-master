/**
 * VFS path move judgments (pure computation).
 *
 * move / 幂等 mkdir 的判定件：输入是调用方已经取回的读、列表结果这类普通数据，
 * 输出是决定与错误。读、写、列表、改名这些异步步骤住调用它的管理器
 * （manager/vfs/vfs-move.manager 的 move、ensure-directory-chain.manager 的父目录链、
 * fs-command.manager 的 mv/cp 分支）——本文件不收服务、不收取件口，没有任何
 * 返回 Promise 的成员。
 *
 * @module domain/component/vfs/vfs-move
 */

import { AppError, AppErrorOps } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import { Path } from "@/api/common/path.js";
import type { VfsListEntry } from "@/api/model/vfs/vfs-list-entry.js";
import type { VfsReadResult } from "@/api/model/vfs/vfs-reading.js";

/** move 目标已存在的统一冲突错误（写前失败，防 rename 冲突覆盖目标）。 */
const alreadyExistsError = (to: string): Result<void, AppError> => Result.err(new AppError("VFS_ALREADY_EXISTS", { detail: `Path already exists: ${to}`, path: to }));

export const VfsMove = {
    /**
   * mkdir 撞 ALREADY_EXISTS 后的二段探测判定（纯）：读得文件内容 → NOT_A_DIRECTORY；
   * 读得 IS_DIRECTORY → 幂等成功；其余错误透传。
   *
   * nm-style: keep-public — 「已存在目录视为成功、文件报 NOT_A_DIRECTORY」的 mkdir 幂等判据（mkdir → read 二段探测）由本判定承载，与下方 ignoreExistingMkdir 的宽松口径（不区分文件/目录）是两条语义；唯一生产调用方 ensure-directory-chain.manager 在 mkdir ALREADY_EXISTS 后取回探测读，再把读结果交给本判定。
   */
    probeExisting(read: Result<VfsReadResult, AppError>, path: string): Result<void, AppError> {
        if (read.ok) {
            return Result.err(new AppError("VFS_NOT_A_DIRECTORY", { detail: `Not a directory: ${path}`, path }));
        }
        if (read.error.key === "VFS_IS_DIRECTORY") {
            return Result.ok(undefined);
        }
        return Result.err(read.error);
    },

    /** mkdir that treats ALREADY_EXISTS as success (idempotent directory chain). */
    ignoreExistingMkdir(made: Result<void, AppError>): Result<void, AppError> {
        if (made.ok || AppErrorOps.is(made.error, "VFS_ALREADY_EXISTS")) {
            return Result.ok(undefined);
        }
        return Result.err(made.error);
    },

    /** move 目标冲突探测第一段（纯）：目标读得内容或目录行 → ALREADY_EXISTS；其余路径错误透传；NOT_FOUND 交下一段列表探测。 */
    // nm-style: keep-public — 拆层裁定（2026-12-13）：冲突判定是纯计算、住组件层，取数与落库住调用方管理器（fetch→judge→write 循环的判定点）；内联回 vfs-move.manager 会把判定折回 IO 编排、组件层清空，违背本轮验收标准。
    checkTarget(targetRead: Result<VfsReadResult, AppError>, to: string): Result<void, AppError> {
        if (targetRead.ok || targetRead.error.key === "VFS_IS_DIRECTORY") {
            return alreadyExistsError(to);
        }
        if (targetRead.error.key !== "VFS_NOT_FOUND") {
            return Result.err(targetRead.error);
        }
        return Result.ok(undefined);
    },

    /** move 目标冲突探测第二段（纯）：非空列表（含目录行自身）→ ALREADY_EXISTS；列表错误透传（NOT_FOUND 不算冲突）。 */
    // nm-style: keep-public — 同 checkTarget：拆层裁定的判定点留组件层，唯一生产调用方是取数壳（vfs-move.manager），不可内联。
    checkTargetList(targetList: Result<VfsListEntry[], AppError>, to: string): Result<void, AppError> {
        if (targetList.ok) {
            const hasDirRow = targetList.value.some((e) => e.kind === "directory" && Path.stripTrailingSlash(e.path) === Path.stripTrailingSlash(to));
            if (targetList.value.length > 0 || hasDirRow) return alreadyExistsError(to);
            return Result.ok(undefined);
        }
        if (targetList.error.key !== "VFS_NOT_FOUND") {
            return Result.err(targetList.error);
        }
        return Result.ok(undefined);
    },

    /**
   * move 源形态判定（纯）：读得内容 → 文件；IS_DIRECTORY → 有 directory 行（空目录也
   * 是真实目录，直接判为目录移动，不依赖子项列表——list 只返回子项、不含目录自身行，
   * 空目录下列表恒空）；NOT_FOUND → 交列表兜底；其余透传。
   */
    // nm-style: keep-public — 拆层裁定（2026-12-13）：源形态判定是纯计算、住组件层，唯一生产调用方是 vfs-move.manager 的取数壳，内联会把判定折回 IO 编排、组件层清空，违背本轮验收标准（与同文件 checkTarget 同一拍板）。
    classifySource(fromRead: Result<VfsReadResult, AppError>): Result<"file" | "directoryRow" | "tree", AppError> {
        if (fromRead.ok) return Result.ok("file");
        if (fromRead.error.key === "VFS_IS_DIRECTORY") return Result.ok("directoryRow");
        if (fromRead.error.key !== "VFS_NOT_FOUND") return Result.err(fromRead.error);
        return Result.ok("tree");
    },

    /**
   * 无 directory 行的目录形态收尾判定（纯）：列表自身报 NOT_FOUND 或返回空列表
   * （幽灵路径，无行、无子项）维持 NOT_FOUND；有子项 → 前缀改名。
   */
    // nm-style: keep-public — 同 checkTarget：拆层裁定的判定点留组件层，唯一生产调用方是取数壳（vfs-move.manager），不可内联。
    entriesVerdict(entries: Result<VfsListEntry[], AppError>, from: string): Result<void, AppError> {
        if (!entries.ok) return Result.err(entries.error);
        if (entries.value.length === 0) {
            return Result.err(new AppError("VFS_NOT_FOUND", { detail: `Path not found: ${from}`, path: from }));
        }
        return Result.ok(undefined);
    },
} as const;

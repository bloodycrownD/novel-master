/**
 * 导入目标绝对路径的合法性判定（六根白名单）。
 *
 * 统一路径模型下 scope 维度删除（变更点 12），导入链的会话专属副作用（baseline
 * 补点、提示词缓存清理）改由 targetDir 路径前缀反推（`VfsRoots.sessionContextOfPath`）；
 * 规则补行按 targetDir 绝对路径直 upsert（变更点 35，无 scope 键）。本模块是这些
 * 副作用与导入目标校验的唯一判据；根合成与反推单源在 `vfs-roots.ts`。
 *
 * @module domain/component/vfs/import-target-context
 */

import { Path } from "@/api/common/path.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import { VfsZipPath } from "@/internal/domain/component/zip/vfs-zip-path.js";
import { VfsRoots } from "@/api/model/vfs/vfs-roots.js";

export const ImportTargetContext = {
    /**
   * 六个合法导入根（变更点 17 / §3.6）白名单判定：`/meta`、`/workplace`、
   * `/projects/{pid}/meta`、`/projects/{pid}/workplace`、
   * `/projects/{pid}/sessions/{sid}/meta`、`/projects/{pid}/sessions/{sid}/workplace`。
   * 匹配方式 = 等于根或以「根 + `/`」为前缀（段边界，`Path.hasPrefix`）；
   * 缺省 `/`（整库导入）不合法，会被拒。
   */
    /**
   * 导入链的目标目录解析三步（card 与 zip 两条导入链逐行同构，抽到此单源）：
   * confirmed 门闸 → 目标目录规范化（`VfsZipPath.resolveDirectoryPath`，缺省 `/`）→
   * 六根白名单（`withinLegalImportRoot`；变更点 17 / §3.6，缺省 `/` 整库导入同样被拒）。
   * 两处失败的错误码/文案/detail 形状两端不同，由调用方以回调各自传入，本函数不硬编码。
   * 「目标目录是文件」的检查要走 repo IO，见 manager 层的 ImportTargetChecks。
   */
    resolveDirectory(options: {readonly confirmed: boolean; readonly directoryPath?: string}, errors: {readonly notConfirmed: () => AppError; readonly outsideLegalRoot: (directoryPath: string) => AppError}): Result<string, AppError> {
        if (!options.confirmed) return Result.err(errors.notConfirmed());
        const directoryPathResult = VfsZipPath.resolveDirectoryPath(options.directoryPath);
        if (!directoryPathResult.ok) return Result.err(directoryPathResult.error);
        if (!ImportTargetContext.withinLegalImportRoot(directoryPathResult.value)) return Result.err(errors.outsideLegalRoot(directoryPathResult.value));
        return Result.ok(directoryPathResult.value);
    },

    withinLegalImportRoot(path: string): boolean {
        if (Path.hasPrefix(path, VfsRoots.globalMeta())) return true;
        if (Path.hasPrefix(path, VfsRoots.globalWorkplace())) return true;
        const session = VfsRoots.sessionContextOfPath(path);
        if (session != null) {
            return Path.hasPrefix(path, VfsRoots.sessionMeta(session.projectId, session.sessionId)) || Path.hasPrefix(path, VfsRoots.sessionWorkplace(session.projectId, session.sessionId));
        }
        const project = VfsRoots.projectIdOfPath(path);
        if (project != null) {
            return Path.hasPrefix(path, VfsRoots.projectMeta(project)) || Path.hasPrefix(path, VfsRoots.projectWorkplace(project));
        }
        return false;
    },
} as const;

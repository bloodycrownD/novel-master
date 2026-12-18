/**
 * Desktop VFS 角色卡导入：Electron dialog 选 png/json → Core 统一导入服务（importCharacterCard）。
 *
 * 选文件在 Main，解析在选文件之后、写库之前；核心报 needs-confirm 时把字节连同冲突交还处理器弹覆盖确认框。
 *
 * @module services/vfs-character-card
 */
import { type AppError, Result } from "@novel-master/core/common";
import type { VfsImportOutcome } from "@novel-master/core/service/vfs";
import { coreT } from "../../../shared/logic/core-i18n.js";
import { dialog, type BrowserWindow } from "electron";
import { readFile } from "node:fs/promises";
import type { DesktopNovelMasterRuntime } from "../runtime/desktop-runtime-singleton.js";

type ImportCardOptions = { readonly directoryPath: string };

/** 选文件后的进度：用户取消选文件，或核心导入结果（需要确认时带上字节，供确认后重调）。 */
type ImportCardProgress = "cancelled" | ({ readonly bytes: Uint8Array } & VfsImportOutcome);

export const VfsCharacterCardService = {
    /**
   * 弹出文件选择框，读取 png/json 字节后调用 Core 角色卡导入服务。
   * 取消选文件返回 `cancelled`；解析/写库失败沿 `Result.err` 返回；
   * 目标目录已有文件且未确认覆盖时返回核心的 needs-confirm（带字节）。targetPath 为绝对路径。
   */
    // nm-style: keep-public — Electron 平台边界（dialog 选文件）与 core 导入的编排入口：core 不碰平台 API，desktop 侧此编排即角色卡导入的唯一入口，测试直引对拍编排。
    async importWithDialog(runtime: DesktopNovelMasterRuntime, options: ImportCardOptions, parentWindow?: BrowserWindow | null): Promise<Result<ImportCardProgress, AppError>> {
        const win = parentWindow ?? undefined;
        const dialogOpts = {
            filters: [
                { name: coreT({key: "ui.vfs.import_kind_card"}), extensions: ["png", "json"] },
                { name: "PNG", extensions: ["png"] },
                { name: "JSON", extensions: ["json"] },
            ],
            properties: ["openFile" as const],
        };
        const result = win ? await dialog.showOpenDialog(win, dialogOpts) : await dialog.showOpenDialog(dialogOpts);
        if (result.canceled || result.filePaths.length === 0) {
            return Result.ok("cancelled");
        }

        const bytes = new Uint8Array(await readFile(result.filePaths[0]!));
        const outcome = await runtime.vfsIo().importCharacterCard({ bytes, targetPath: options.directoryPath });
        if (!outcome.ok) {
            return Result.err(outcome.error);
        }
        return Result.ok({ ...outcome.value, bytes });
    },
} as const;


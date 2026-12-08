/**
 * Desktop VFS 角色卡导入：Electron dialog 选 png/json → Core 统一导入服务（format character-card）。
 *
 * 编排与 ZIP 导入同构：确认在 Renderer，选文件在 Main，解析在选文件之后、写库之前。
 *
 * @module services/vfs-character-card
 */
import { AppError, Result } from "@novel-master/core/common";
import { coreT } from "../../../shared/logic/core-i18n.js";
import { dialog, type BrowserWindow } from "electron";
import { readFile } from "node:fs/promises";
import type { DesktopNovelMasterRuntime } from "../runtime/desktop-runtime-singleton.js";

type ImportCardOptions = { readonly confirmed: boolean; readonly directoryPath: string };

export const VfsCharacterCardService = {
    /**
   * 弹出文件选择框，读取 png/json 字节后调用 Core 统一导入服务。
   * 取消选文件返回 `cancelled`；解析/写库失败沿 `Result.err` 返回——失败不再
   * 返回 imported（旧账修复：此前不检查 Result，失败也谎报 imported）。
   * targetDir 为绝对路径（六个合法根之一或其子目录，白名单校验在 core）。
   */
    // nm-style: keep-public — Electron 平台边界（dialog 选文件）与 core 导入的编排入口：core 不碰平台 API，desktop 侧此编排即角色卡导入的唯一入口，测试直引对拍编排。
    async importWithDialog(runtime: DesktopNovelMasterRuntime, options: ImportCardOptions, parentWindow?: BrowserWindow | null): Promise<Result<"imported" | "cancelled", AppError>> {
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
        const outcome = await runtime.vfsIo().import({ format: "character-card", targetDir: options.directoryPath, bytes, fileName: "", overwriteConfirmed: options.confirmed });
        if (!outcome.ok) return Result.err(outcome.error);
        // desktop 的确认框在 Renderer 前置，正常调用恒带确认；统一协议里未确认
        // 返回 needs-confirm（非错误），此处映射回改前的 NOT_CONFIRMED 错误面。
        if (outcome.value.kind !== "done") {
            return Result.err(new AppError("VFS_CHARACTER_CARD_NOT_CONFIRMED", { detail: "import requires explicit confirmation (confirm dialog)" }));
        }
        return Result.ok("imported");
    },
} as const;


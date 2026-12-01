/**
 * Desktop VFS 角色卡导入：Electron dialog 选 png/json → Core 统一导入服务（format character-card）。
 *
 * 编排与 ZIP 导入同构：确认在 Renderer，选文件在 Main，解析在选文件之后、写库之前。
 *
 * @module services/vfs-character-card
 */
import { VfsServiceFactory, type VfsScope } from "@novel-master/core/vfs";
import { AppError, Result } from "@novel-master/core/errors";
import { coreT } from "../../../shared/logic/core-i18n.js";
import { dialog, type BrowserWindow } from "electron";
import { readFile } from "node:fs/promises";
import type { DesktopNovelMasterRuntime } from "../runtime/types.js";

type ImportCardOptions = { readonly confirmed: boolean; readonly directoryPath?: string };

export namespace VfsCharacterCardService {
    /**
   * 弹出文件选择框，读取 png/json 字节后调用 Core 统一导入服务。
   * 取消选文件返回 `cancelled`；解析/写库失败沿 `Result.err` 返回——失败不再
   * 返回 imported（旧账修复：此前不检查 Result，失败也谎报 imported）。
   */
    export async function importWithDialog(runtime: DesktopNovelMasterRuntime, scope: VfsScope, options: ImportCardOptions, parentWindow?: BrowserWindow | null): Promise<Result<"imported" | "cancelled", AppError>> {
        const directoryPath = options.directoryPath == null || options.directoryPath.trim() === "" ? "/" : options.directoryPath;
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
        const io = VfsServiceFactory.createIo(runtime.conn);
        const outcome = await io.import(scope, { format: "character-card", targetDir: directoryPath, bytes, fileName: "", overwriteConfirmed: options.confirmed });
        if (!outcome.ok) return Result.err(outcome.error);
        // desktop 的确认框在 Renderer 前置，正常调用恒带确认；统一协议里未确认
        // 返回 needs-confirm（非错误），此处映射回改前的 NOT_CONFIRMED 错误面。
        if (outcome.value.kind !== "done") {
            return Result.err(new AppError("VFS_CHARACTER_CARD_NOT_CONFIRMED", { detail: "import requires explicit confirmation (confirm dialog)" }));
        }
        return Result.ok("imported");
    }
}

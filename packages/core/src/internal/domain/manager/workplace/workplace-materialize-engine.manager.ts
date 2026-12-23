/**
 * Workplace 物化引擎：从 RuleView 读取正文并拼接持久块。
 *
 * @module domain/manager/workplace/workplace-materialize-engine
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import { WorkplaceDisplay } from "../../component/workplace/workplace-file-block-formatter.js";
import type { WorkplaceRuleView } from "@/api/model/workplace/workplace-rule-view.js";

export class WorkplaceMaterializeEngine {
    private static get vfsEntryRepository() { return CoreContainer.get("vfsEntryRepository"); }

    private static get vfsContentRepository() { return CoreContainer.get("vfsContentRepository"); }

    /**
   * 从规则视图物化持久 workplace 块文本。
   * 按 DFS 文件行顺序遍历；仅对非 hidden 且 full/header 档位读取 VFS 正文。
   */
    // nm-style: keep-public — evaluate → materialize 两步管线各自的 IO 语义相反：评估产物 WorkplaceRuleView 是 WorkplaceViewCache 的缓存单元（纯规则数据），物化则读**当前** VFS 正文逐行渲染（不可缓存，见 workplace.manager materializePersistBlock 的 mtime 注释）；单测直接对拍 view → 块文本的管线契约，生产入口在 workplace.manager.materializePersistBlock。
    static async materializeBlockFromView(view: WorkplaceRuleView, mtimeByPath: ReadonlyMap<string, number>): Promise<Result<string, AppError>> {
        // 对象装配拍板②：读取用仓储行取件（依赖收在私有取值属性；调用点在事务外——物化读的是提交后的当前 VFS 正文）。
        const vfs = WorkplaceMaterializeEngine.vfsEntryRepository;
        const contentStore = WorkplaceMaterializeEngine.vfsContentRepository;
        const blocks: string[] = [];
        for (const row of view.rows) {
            if (row.kind !== "file") {
                continue;
            }
            const display = view.displayByPath.get(row.path) ?? row.displayState;
            if (display === "hidden") {
                continue;
            }
            let content = "";
            if (display === "full" || display === "header") {
                // 统一路径模型：path 即对外绝对路径，单树点查无 scope 维度
                const entry = await vfs.queryByPath(row.path);
                if (!entry.ok) {
                    return Result.err(entry.error);
                }
                if (entry.value != null && entry.value.entryKind === "file") {
                    const contentHash = entry.value.contentHash;
                    if (contentHash == null || contentHash.length === 0) {
                        return Result.err(new AppError("VFS_CONTENT_BLOB_MISSING", { path: row.path, detail: "文件没有正文" }));
                    }
                    const loaded = await contentStore.queryByHashes([contentHash]);
                    if (!loaded.ok) {
                        return Result.err(loaded.error);
                    }
                    const text = loaded.value.get(contentHash);
                    if (text == null) {
                        return Result.err(new AppError("VFS_CONTENT_BLOB_MISSING", { path: row.path, contentHash, detail: `文件正文不存在: ${contentHash}` }));
                    }
                    content = text;
                }
            }
            const block = WorkplaceDisplay.renderFileBlock({
                logicalPath: row.path,
                mtimeMs: mtimeByPath.get(row.path) ?? 0,
                display,
                content,
            });
            blocks.push(block);
        }
        return Result.ok(WorkplaceDisplay.joinFileBlocks(blocks));
    }
}

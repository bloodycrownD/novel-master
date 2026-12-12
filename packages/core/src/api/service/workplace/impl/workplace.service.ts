/**
 * Workplace service facade.
 *
 * 实现已下沉 manager/workplace/workplace.manager.ts（同域引擎
 * WorkplaceMaterializeEngine/WorkplaceRuleEngine 随宿主同函数域），本文件只保留
 * 应用在调的 9 个端口方法与两个测试接缝（materializeLiveView /
 * materializePersistBlock）的转调。`listDirRules` 仅管理器（manager/tool/overflow-sink.manager）、
 * `renderFileTree` 仅内部管理器（agent-runner / expand-dynamic-macros）消费，
 * 不进门面。登记行 `workplace`（零参行体）；管理器经取值属性取内部行
 * workplaceManager；rootPath 是每个用到它的方法的首个参数（负责人追加定稿
 * 「不做按参数现造的行」）。
 *
 * @module service/workplace/impl/workplace.service
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import { CoreInternal } from "@/api/registry/core-internal.js";
import type { SetDirRuleInput, SetFileRuleInput, WorkplaceDirEntry, WorkplaceDirRule, WorkplaceListRow } from "@/api/model/workplace/workplace-types.js";
import type { WorkplaceRuleView } from "@/api/model/workplace/workplace-rule-view.js";
import type { WorkplaceLiveView, WorkplacePersistBlock } from "@/internal/domain/model/workplace/workplace.js";

/**
 * Workplace service backed by vfs_entry and workplace tables.
 */
export class DefaultWorkplaceService {
    // 对象装配拍板②：管理器依赖经取值属性取内部行 workplaceManager（类内不存
    // 和某一代绑定的实例），rootPath 由调用方逐方法上传。
    private get manager() { return CoreInternal.get("workplaceManager"); }

    async setDirRule(rootPath: string, input: SetDirRuleInput): Promise<Result<void, AppError>> {
        return this.manager.setDirRule(rootPath, input);
    }

    async getDirRule(dirPath: string): Promise<Result<WorkplaceDirRule | undefined, AppError>> {
        return this.manager.getDirRule(dirPath);
    }

    async setFileRule(input: SetFileRuleInput): Promise<Result<void, AppError>> {
        return this.manager.setFileRule(input);
    }

    async deleteRules(pathPrefix: string): Promise<Result<void, AppError>> {
        return this.manager.deleteRules(pathPrefix);
    }

    async renameRules(oldPrefix: string, newPrefix: string): Promise<Result<void, AppError>> {
        return this.manager.renameRules(oldPrefix, newPrefix);
    }

    /** 实现内部函数（不在 WorkplaceService 端口上）：测试接缝，转调管理器（见 workplace.manager.ts）。 */
    async materializeLiveView(rootPath: string): Promise<Result<WorkplaceLiveView, AppError>> {
        return this.manager.materializeLiveView(rootPath);
    }

    /** 实现内部函数（不在 WorkplaceService 端口上）：测试接缝，转调管理器（见 workplace.manager.ts）。 */
    async materializePersistBlock(rootPath: string): Promise<Result<WorkplacePersistBlock, AppError>> {
        return this.manager.materializePersistBlock(rootPath);
    }

    async evaluateRuleView(rootPath: string): Promise<Result<WorkplaceRuleView, AppError>> {
        return this.manager.evaluateRuleView(rootPath);
    }

    async buildListRows(rootPath: string): Promise<Result<WorkplaceListRow[], AppError>> {
        return this.manager.buildListRows(rootPath);
    }

    // nm-style: keep-public — WorkplaceService 端口契约方法（workplace.port.ts），mobile VfsListManager.reloadRows 单点消费；端口方法不能内联进调用方，内联等于删端口声明
    async listDir(rootPath: string, dir: string): Promise<Result<WorkplaceDirEntry[], AppError>> {
        return this.manager.listDir(rootPath, dir);
    }

    /** nm-style: keep-public — WorkplaceService 端口契约方法；内联等于删端口声明。 */
    relativePath(rootPath: string, path: string): Result<string, AppError> {
        return this.manager.relativePath(rootPath, path);
    }
}

/**
 * Workplace service facade.
 *
 * 实现已下沉 manager/workplace/workplace.manager.ts（同域引擎
 * WorkplaceMaterializeEngine/WorkplaceRuleEngine 随宿主同函数域），本文件只保留
 * 应用在调的 9 个端口方法与两个测试接缝（materializeLiveView /
 * materializePersistBlock）的转调。`listDirRules` 仅管理器（manager/tool/overflow-sink.manager）、
 * `renderFileTree` 仅内部管理器（agent-runner / expand-dynamic-macros）消费，
 * 不进门面——两者随实现落在管理器上，由装配链按消费侧注入管理器实例。
 *
 * @module service/workplace/impl/workplace.service
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import { WorkplaceManager } from "@/internal/domain/manager/workplace/workplace.manager.js";
import type { SetDirRuleInput, SetFileRuleInput, WorkplaceDirEntry, WorkplaceDirRule, WorkplaceListRow } from "@/api/model/workplace/workplace-types.js";
import type { WorkplaceRuleView } from "@/api/model/workplace/workplace-rule-view.js";
import type { WorkplaceLiveView, WorkplacePersistBlock } from "@/internal/domain/model/workplace/workplace.js";

/**
 * Workplace service backed by vfs_entry and workplace tables.
 */
export class DefaultWorkplaceService {
    readonly rootPath: string;

    constructor(private readonly manager: WorkplaceManager) {
        this.rootPath = manager.rootPath;
    }

    async setDirRule(input: SetDirRuleInput): Promise<Result<void, AppError>> {
        return this.manager.setDirRule(input);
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
    async materializeLiveView(): Promise<Result<WorkplaceLiveView, AppError>> {
        return this.manager.materializeLiveView();
    }

    /** 实现内部函数（不在 WorkplaceService 端口上）：测试接缝，转调管理器（见 workplace.manager.ts）。 */
    async materializePersistBlock(): Promise<Result<WorkplacePersistBlock, AppError>> {
        return this.manager.materializePersistBlock();
    }

    async evaluateRuleView(): Promise<Result<WorkplaceRuleView, AppError>> {
        return this.manager.evaluateRuleView();
    }

    async buildListRows(): Promise<Result<WorkplaceListRow[], AppError>> {
        return this.manager.buildListRows();
    }

    // nm-style: keep-public — WorkplaceService 端口契约方法（workplace.port.ts），mobile VfsListManager.reloadRows 单点消费；端口方法不能内联进调用方，内联等于删端口声明
    async listDir(dir: string): Promise<Result<WorkplaceDirEntry[], AppError>> {
        return this.manager.listDir(dir);
    }

    /** nm-style: keep-public — WorkplaceService 端口契约方法；内联等于删端口声明。 */
    relativePath(path: string): Result<string, AppError> {
        return this.manager.relativePath(path);
    }
}

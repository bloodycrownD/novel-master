/**
 * 工作区服务：把组装提示词用的读库查询转交给工作区管理器，自己不做编排、不持有状态。
 *
 * @module service/workplace/impl/workplace.service
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";
import type { WorkplaceRuleView } from "@/api/model/workplace/workplace-rule-view.js";
import type { WorkplaceLiveView, WorkplacePersistBlock } from "@/api/model/workplace/workplace-views.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import type { WorkplaceService as WorkplaceServicePort } from "../port/workplace.port.js";

export class DefaultWorkplaceService implements WorkplaceServicePort {
    private get manager() { return CoreContainer.get("workplaceManager"); }

    evaluateRuleView(rootPath: string): Promise<Result<WorkplaceRuleView, AppError>> {
        return this.manager.evaluateRuleView(rootPath);
    }

    materializeLiveView(rootPath: string): Promise<Result<WorkplaceLiveView, AppError>> {
        return this.manager.materializeLiveView(rootPath);
    }

    materializePersistBlock(rootPath: string): Promise<Result<WorkplacePersistBlock, AppError>> {
        return this.manager.materializePersistBlock(rootPath);
    }

    renderFileTree(rootPath: string): Promise<Result<string, AppError>> {
        return this.manager.renderFileTree(rootPath);
    }
}

/**
 * 会话模板服务实现：按会话编号找到所属项目，转交模板管理器整树替换。
 *
 * @module api/service/template/impl/template.service
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import type { TemplateService } from "../port/template.port.js";

export class DefaultTemplateService implements TemplateService {
    /** 会话行（仓储行）：按会话找所属项目。 */
    private get sessionRepository() { return CoreContainer.get("sessionRepository"); }

    /** 模板拉取 / 推送（管理器行）。 */
    private get templateManager() { return CoreContainer.get("templateManager"); }

    /** 会话所属项目；会话不在（或已删）报 CHAT_NOT_FOUND。 */
    private async projectOf(sessionId: string): Promise<Result<string, AppError>> {
        const found = await this.sessionRepository.queryById(sessionId, { deleted: false });
        if (!found.ok) {
            return Result.err(found.error);
        }
        if (found.value == null) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `session not found: ${sessionId}`, kind: "session", id: sessionId }));
        }
        return Result.ok(found.value.projectId);
    }

    /** 拉取：把项目模板整树覆盖到会话工作区，清会话 checkpoint 与 prompt 缓存。 */
    async pullSessionTemplate(sessionId: string): Promise<Result<void, AppError>> {
        const projectId = await this.projectOf(sessionId);
        if (!projectId.ok) {
            return Result.err(projectId.error);
        }
        return this.templateManager.pull(projectId.value, sessionId, { clearCheckpoints: true });
    }

    /** 推送：把会话工作区整树覆盖回项目模板。 */
    async pushSessionTemplate(sessionId: string): Promise<Result<void, AppError>> {
        const projectId = await this.projectOf(sessionId);
        if (!projectId.ok) {
            return Result.err(projectId.error);
        }
        return this.templateManager.push(projectId.value, sessionId);
    }
}

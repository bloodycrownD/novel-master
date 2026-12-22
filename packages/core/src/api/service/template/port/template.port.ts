/**
 * 会话模板服务端口（`@novel-master/core/service/template`）：把项目模板拉进会话、把会话工作区推成项目模板。
 *
 * @module api/service/template/port/template.port
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";

/** 会话模板的拉取与推送；树复制、事务、回收的权威在模板管理器。 */
export interface TemplateService {
    /**
     * 用项目模板覆盖会话的文件域和工作区；清掉会话文件数据，不动消息。
     * 会话存在性校验只在管理器里做一次。
     */
    pullSessionTemplate(sessionId: string): Promise<Result<void, AppError>>;

    /**
     * 用当前会话工作区（文件 + 工作区规则）整树覆盖项目模板，
     * 后续新建的会话和其它会话「从上级同步」都会拿到覆盖后的母本。
     */
    pushSessionTemplate(sessionId: string): Promise<Result<void, AppError>>;
}

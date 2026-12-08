/**
 * Template pull service factory.
 *
 * @module service/template/create-template-pull-service
 */

import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";
import { DefaultTemplatePullService } from "@/internal/domain/manager/template/template-pull.manager.js";

/** Template pull service 工厂集合。 */
export const TemplatePullServiceFactory = {
    /**
   * Creates a {@link DefaultTemplatePullService} for the given connection.
   *
   * nm-style: keep-public — 不在任何公开桶转出（负责人裁决：维持现状不新增公开面），
   * 两份 template 测试经源路径直连本工厂构造服务。生产侧已零直调（session 走
   * DefaultTemplatePullService 直造）。
   */
    create(conn: TdbcConnection): DefaultTemplatePullService {
        return new DefaultTemplatePullService(conn);
    },
} as const;

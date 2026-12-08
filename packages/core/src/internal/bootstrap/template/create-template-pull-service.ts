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
   * nm-style: keep-public — 公共 barrel（@novel-master/core/workplace）暴露的装配入口，11 处测试经它构造服务；
   * 生产侧 chat session.service 也经本工厂调用（不再直接 new impl）。撤导出需同步 barrel 与测试。
   */
    create(conn: TdbcConnection): DefaultTemplatePullService {
        return new DefaultTemplatePullService(conn);
    },
} as const;

/**
 * project 域服务出口（`@novel-master/core/service/project`）：项目增删改查与复制的端口类型。
 * 服务实例不在这里交付——取用经 `CoreServices.get("projectService")`。
 *
 * @module api/service/project
 */

export type { ProjectService } from "./port/project.port.js";

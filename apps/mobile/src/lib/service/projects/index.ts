/**
 * 项目域出口（spec service-composition §2.1）：只 re-export 域端口类型，
 * 不转出任何实现值（裁决 7）。界面 / hooks 引域内类型从这里取；服务实例
 * 一律经登记表取用：`Services.get('chatProjects')` / `Services.get('projectComposerStatus')`
 * （@/lib/service/registry）。
 */
export type {ProjectsService} from './port/projects.port';
export type {ProjectComposerStatusService} from './port/project-composer-status.port';

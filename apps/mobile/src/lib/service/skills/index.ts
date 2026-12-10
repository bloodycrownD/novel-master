/**
 * 技能域出口（spec service-composition §2.1）：只 re-export 域端口类型，
 * 不转出任何实现值（裁决 7）。消费方引类型走这里；取服务一律
 * `Services.get('skills')`（@/lib/service/registry）。
 */
export type {SkillsService, SkillsServiceDeps} from './port/skills.port';
export type {SkillInfoChanges, SkillServiceHandle, ProjectServiceHandle, SkillZipImportParams, SkillDocCreateParams} from './port/skills.port';

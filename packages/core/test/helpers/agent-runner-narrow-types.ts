import type { Result } from "../../src/api/common/errors/result.js";
import type { AppError } from "../../src/api/common/errors/app-error.js";
import type { Skill, SkillLocationFilter } from "../../src/api/model/skills/skill.js";

/**
 * agent-runner 测试假件用的两个「窄」结构：技能服务与偏好各只声明 runner 读的那几个口。
 * 生产侧已直接用登记表里的真实类型（CoreSet["skillManager"] / CoreSet["persistentPreferences"]），
 * 这两个结构只服务测试假件的结构化类型。
 */
export export interface AgentRunnerSkills {
    queryValidSkillByProjectId(projectId: string): Promise<Result<Skill[], AppError>>;
    queryByLocation(location: SkillLocationFilter): Promise<Result<Skill[], AppError>>;
}

export export interface AgentRunnerPreferences {
    getThinkingContextEnabled(): Promise<Result<boolean, AppError>>;
}

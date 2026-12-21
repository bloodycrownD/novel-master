/**
 * 技能在手机端的服务：直接实现核心包的 SkillService 端口并逐个方法薄转发。
 * 另存为、选文件是界面的动作，界面自己调系统文件管理器。
 *
 * @module api/skills/skills.service
 */
import {Result, type AppError} from '@novel-master/core/common';
import type {Skill, SkillInsertParams, SkillLocation, SkillLocationFilter, SkillZipInfo} from '@novel-master/core/model/skills';
import type {SkillService as CoreSkillPort} from '@novel-master/core/service/skills';
import {CoreServices} from '@novel-master/core/registry';

export class SkillsService implements CoreSkillPort {
    private get skillCoreService(): CoreSkillPort {
        return CoreServices.get('skillsService');
    }

    queryByLocation(location: SkillLocationFilter): Promise<Result<Skill[], AppError>> {
        return this.skillCoreService.queryByLocation(location);
    }

    queryValidSkillByProjectId(projectId: string): Promise<Result<Skill[], AppError>> {
        return this.skillCoreService.queryValidSkillByProjectId(projectId);
    }

    insert(params: SkillInsertParams): Promise<Result<void, AppError>> {
        return this.skillCoreService.insert(params);
    }

    updateByParams(location: SkillLocation, skill: Skill): Promise<Result<void, AppError>> {
        return this.skillCoreService.updateByParams(location, skill);
    }

    deleteByParams(location: SkillLocation): Promise<Result<void, AppError>> {
        return this.skillCoreService.deleteByParams(location);
    }

    /** 解析技能 ZIP 字节（表单预填用）；核心异步解析并发导入开始 / 结束事件，全局加载条显示。 */
    parseZip(bytes: Uint8Array): Promise<Result<SkillZipInfo, AppError>> {
        return this.skillCoreService.parseZip(bytes);
    }

    exportZip(location: SkillLocation): Promise<Result<Uint8Array, AppError>> {
        return this.skillCoreService.exportZip(location);
    }
}

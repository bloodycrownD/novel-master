/**
 * 技能在手机端的服务：直接实现核心包的 SkillService 端口并逐个方法薄转发。
 * 手机端多出来的只有导入前的 ZIP 解析（核心 SkillZip，异步），解析期间发文件树导入的
 * 开始 / 结束事件，全局加载条据此显示。另存为、选文件是界面的动作，界面自己调系统文件管理器。
 *
 * @module api/skills/skills.service
 */
import {Result, type AppError, type SimpleEventBus} from '@novel-master/core/common';
import {EVENT_VFS_IMPORT_FINISHED, EVENT_VFS_IMPORT_STARTED} from '@novel-master/core/model/events';
import {SkillZip, type Skill, type SkillInsertParams, type SkillLocation, type SkillLocationFilter, type SkillZipInfo} from '@novel-master/core/model/skills';
import type {SkillService as CoreSkillPort} from '@novel-master/core/service/skills';
import {CoreServices} from '@novel-master/core/registry';
import {Container} from '@/lib/container';

export class SkillsService implements CoreSkillPort {
    private get coreSkills(): CoreSkillPort {
        return CoreServices.get('skillsService');
    }

    private get eventBus(): SimpleEventBus {
        return Container.get('eventBus');
    }

    queryByLocation(location: SkillLocationFilter): Promise<Result<Skill[], AppError>> {
        return this.coreSkills.queryByLocation(location);
    }

    queryValidSkillByProjectId(projectId: string): Promise<Result<Skill[], AppError>> {
        return this.coreSkills.queryValidSkillByProjectId(projectId);
    }

    insert(params: SkillInsertParams): Promise<Result<void, AppError>> {
        return this.coreSkills.insert(params);
    }

    updateByParams(location: SkillLocation, skill: Skill): Promise<Result<void, AppError>> {
        return this.coreSkills.updateByParams(location, skill);
    }

    deleteByParams(location: SkillLocation): Promise<Result<void, AppError>> {
        return this.coreSkills.deleteByParams(location);
    }

    /** 解析技能 ZIP 字节（表单预填用）；解析期间发导入开始 / 结束事件，全局加载条显示。 */
    async parseZip(bytes: Uint8Array): Promise<Result<SkillZipInfo, AppError>> {
        this.eventBus.publish(EVENT_VFS_IMPORT_STARTED, {path: 'skill.zip'});
        try {
            return await SkillZip.parse(bytes);
        } finally {
            this.eventBus.publish(EVENT_VFS_IMPORT_FINISHED, {path: 'skill.zip'});
        }
    }

    exportZip(location: SkillLocation): Promise<Result<Uint8Array, AppError>> {
        return this.coreSkills.exportZip(location);
    }
}

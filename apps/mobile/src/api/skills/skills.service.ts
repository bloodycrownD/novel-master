/**
 * 技能在手机端的服务：直接实现核心包的 SkillService 端口并逐个方法薄转发。
 * 手机端多出来的只有宿主动作：导入前解析 ZIP（核心 SkillZip，异步）、导出时把核心打好的
 * ZIP 字节交给系统「另存为」。两件都耗时长，前后发文件树导入导出的开始 / 结束事件，
 * 全局加载条据此显示。
 *
 * @module api/skills/skills.service
 */
import {Result, type AppError, type Cancelled, type Completed, type SimpleEventBus} from '@novel-master/core/common';
import {EVENT_VFS_IMPORT_FINISHED, EVENT_VFS_IMPORT_STARTED} from '@novel-master/core/model/events';
import {SkillZip, type Skill, type SkillInsertParams, type SkillLocation, type SkillLocationFilter, type SkillZipInfo} from '@novel-master/core/model/skills';
import type {SkillService as CoreSkillPort} from '@novel-master/core/service/skills';
import {CoreServices} from '@novel-master/core/registry';
import {Container} from '@/lib/container';
import type {VfsIoDocumentManager} from '@/lib/manager/vfs-io-document.manager';

export class SkillsService implements CoreSkillPort {
    private get coreSkills(): CoreSkillPort {
        return CoreServices.get('skillsService');
    }

    private get vfsIoDocumentManager(): VfsIoDocumentManager {
        return Container.get('vfsIoDocumentManager');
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

    // nm-style: keep-public — 服务契约成员：页面经 Container.get('skills') 调用，ZIP 字节取自核心、另存为经系统文件管理器，组装住在服务里不进页面
    /** 导出技能为 ZIP 并另存：核心打包，再经系统「另存为」，文件名是「技能名.zip」；用户取消返回 Cancelled。 */
    async exportZipToFile(location: SkillLocation): Promise<Result<Completed<void> | Cancelled, AppError>> {
        const exported = await this.exportZip(location);
        if (!exported.ok) {
            return Result.err(exported.error);
        }
        return this.vfsIoDocumentManager.saveExportBytes(exported.value, `${location.name}.zip`);
    }
}

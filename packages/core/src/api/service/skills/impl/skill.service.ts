/**
 * {@link SkillService} facade：薄转调内部行 skillManager。
 *
 * @module service/skills/impl/skill.service
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import type { SimpleEventBus } from "@/api/common/events/simple-event-bus.js";
import { EVENT_VFS_IMPORT_FINISHED, EVENT_VFS_IMPORT_STARTED } from "@/api/model/events/event-types.js";

import type { Skill, SkillInsertParams, SkillLocation, SkillLocationFilter } from "@/api/model/skills/skill.js";
import type { SkillZipInfo } from "@/api/model/skills/skill-zip.js";
import { SkillZip } from "@/api/model/skills/skill-zip.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import type { SkillService } from "../port/skill.port.js";

export class DefaultSkillService implements SkillService {
    private get manager() { return CoreContainer.get("skillManager"); }
    private get eventBus(): SimpleEventBus { return CoreContainer.get("eventBus"); }

    async queryByLocation(location: SkillLocationFilter): Promise<Result<Skill[], AppError>> {
        return this.manager.queryByLocation(location);
    }

    async queryValidSkillByProjectId(projectId: string): Promise<Result<Skill[], AppError>> {
        return this.manager.queryValidSkillByProjectId(projectId);
    }

    /** 新建技能；带附加文件（ZIP 导入）时前后发文件树导入的开始 / 结束事件，全局加载条据此显示。 */
    async insert(params: SkillInsertParams): Promise<Result<void, AppError>> {
        if (params.files == null || params.files.length === 0) {
            return this.manager.insert(params);
        }
        const path = `${params.skill.domain}:${params.skill.projectId ?? ""}/${params.skill.name}`;
        this.eventBus.publish(EVENT_VFS_IMPORT_STARTED, { path });
        try {
            return await this.manager.insert(params);
        } finally {
            this.eventBus.publish(EVENT_VFS_IMPORT_FINISHED, { path });
        }
    }

    async updateByParams(location: SkillLocation, skill: Skill): Promise<Result<void, AppError>> {
        return this.manager.updateByParams(location, skill);
    }

    async deleteByParams(location: SkillLocation): Promise<Result<void, AppError>> {
        return this.manager.deleteByParams(location);
    }

    async exportZip(location: SkillLocation): Promise<Result<Uint8Array, AppError>> {
        return this.manager.exportZip(location);
    }

    /** 解析技能 ZIP 字节（导入表单预填用）；解析耗时，前后发文件树导入的开始 / 结束事件，全局加载条据此显示。 */
    async parseZip(bytes: Uint8Array): Promise<Result<SkillZipInfo, AppError>> {
        this.eventBus.publish(EVENT_VFS_IMPORT_STARTED, { path: "skill.zip" });
        try {
            return await SkillZip.parse(bytes);
        } finally {
            this.eventBus.publish(EVENT_VFS_IMPORT_FINISHED, { path: "skill.zip" });
        }
    }
}

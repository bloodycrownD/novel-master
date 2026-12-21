/**
 * Skills IPC handlers：直调 runtime `skills()`（SkillService 端口）。
 *
 * 已知失败沿 `Result` 到达、未知异常就地转码，统一经 `toIpcResult`
 * 的 thunk 形态收口（错误通道迁移四期）。
 */
import type {
    IpcResult,
    SkillDto,
    SkillRefDto,
    SkillsDeleteRequest,
    SkillsEffectiveRequest,
    SkillsInsertRequest,
    SkillsQueryRequest,
    SkillsUpdateRequest,
} from "../../../../shared/ipc-types.js";
import { Result } from "@novel-master/core/common";
import type { SkillLocation, SkillLocationFilter } from "@novel-master/core/service/skills";
import { SkillDtoCodec } from "../../../../shared/logic/skills.js";
import { DesktopRuntimeSingleton } from "../../runtime/desktop-runtime-singleton.js";
import { IpcResults } from "../ipc-result.js";

function toSkillLocation(ref: SkillRefDto): SkillLocation {
    return {
        domain: ref.domain,
        ...(ref.projectId != null ? { projectId: ref.projectId } : {}),
        name: ref.name,
    };
}

export const Skills = {
    async query(req: SkillsQueryRequest): Promise<IpcResult<SkillDto[]>> {
        return IpcResults.from(async () => {
            const built = await DesktopRuntimeSingleton.get();
            if (!built.ok) return Result.err(built.error);
            const location: SkillLocationFilter = {
                domain: req.domain,
                ...(req.projectId != null ? { projectId: req.projectId } : {}),
                ...(req.name != null ? { name: req.name } : {}),
            };
            const listed = await built.value.skills().queryByLocation(location);
            return listed.map((skills) => skills.map((skill) => SkillDtoCodec.to(skill)));
        });
    },

    async effective(req: SkillsEffectiveRequest): Promise<IpcResult<SkillDto[]>> {
        return IpcResults.from(async () => {
            const built = await DesktopRuntimeSingleton.get();
            if (!built.ok) return Result.err(built.error);
            const rt = built.value;
            const effective = await rt.skills().queryValidSkillByProjectId(req.projectId);
            return effective.map((rows) => rows.map((row) => SkillDtoCodec.to(row)));
        });
    },

    async insert(req: SkillsInsertRequest): Promise<IpcResult<void>> {
        return IpcResults.from(async () => {
            const built = await DesktopRuntimeSingleton.get();
            if (!built.ok) return Result.err(built.error);
            const skill = SkillDtoCodec.from(req.skill);
            return built.value.skills().insert({ skill, ...(req.files != null ? { files: req.files } : {}) });
        });
    },

    async update(req: SkillsUpdateRequest): Promise<IpcResult<void>> {
        return IpcResults.from(async () => {
            const built = await DesktopRuntimeSingleton.get();
            if (!built.ok) return Result.err(built.error);
            return built.value.skills().updateByParams(toSkillLocation(req.location), SkillDtoCodec.from(req.skill));
        });
    },

    async remove(req: SkillsDeleteRequest): Promise<IpcResult<void>> {
        return IpcResults.from(async () => {
            const built = await DesktopRuntimeSingleton.get();
            if (!built.ok) return Result.err(built.error);
            return built.value.skills().deleteByParams(toSkillLocation(req));
        });
    },
} as const;

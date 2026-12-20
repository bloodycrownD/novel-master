/**
 * Skills IPC handlers：直调 runtime `skills()`（SkillService 端口）。
 *
 * 已知失败沿 `Result` 到达、未知异常就地转码，统一经 `toIpcResult`
 * 的 thunk 形态收口（错误通道迁移四期）。
 */
import type {
    EffectiveSkillDto,
    IpcResult,
    SkillDto,
    SkillRefDto,
    SkillsDeleteRequest,
    SkillsEffectiveRequest,
    SkillsInsertRequest,
    SkillsQueryRequest,
    SkillsUpdateRequest,
} from "../../../../shared/ipc-types.js";
import { Outcome, Result, type AppError } from "@novel-master/core/common";
import { AssertionError } from "@novel-master/core/common";
import type { Skill, SkillChanges, SkillInsertParams, SkillLocation, SkillQueryParams } from "@novel-master/core/service/skills";
import { coreT } from "../../../../shared/logic/core-i18n.js";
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
            const params: SkillQueryParams = {
                domain: req.domain,
                ...(req.projectId != null ? { projectId: req.projectId } : {}),
                ...(req.name != null ? { name: req.name } : {}),
            };
            const outcome = await built.value.skills().queryByParams(params).result;
            // 本 handler 不调用 abort，cancelled/replaced 不可达；命中即不变量破坏。
            const listed = Outcome.match<Skill[], Result<Skill[], AppError>>(outcome, {
                completed: (skills) => Result.ok(skills),
                cancelled: () => {
                    // nm-throw: keep — 编程错误约定：不变量破坏，走 AssertionError，不占产品码。
                    throw new AssertionError("Skills.query 不可产生 cancelled");
                },
                replaced: () => {
                    // nm-throw: keep — 编程错误约定：不变量破坏，走 AssertionError，不占产品码。
                    throw new AssertionError("Skills.query 不可产生 replaced");
                },
                failed: (error) => Result.err(error),
            });
            return listed.map((skills) => skills.map((skill) => ({
                name: skill.name,
                domain: skill.domain,
                projectId: skill.projectId,
                files: [...skill.files],
                source: skill.source,
                version: skill.version,
                description: skill.description,
                displayName: skill.displayName,
                disabled: skill.disabled,
                valid: skill.valid,
                ...(skill.invalidReason != null ? { invalidReason: coreT(skill.invalidReason) } : {}),
            })));
        });
    },

    async effective(req: SkillsEffectiveRequest): Promise<IpcResult<EffectiveSkillDto[]>> {
        return IpcResults.from(async () => {
            const built = await DesktopRuntimeSingleton.get();
            if (!built.ok) return Result.err(built.error);
            const rt = built.value;
            const effective = await rt.skills().queryValidSkillByProjectId(req.projectId);
            return effective.map((rows) => rows.map((row) => ({
                name: row.name,
                displayName: row.displayName ?? null,
                description: row.description,
                domain: row.domain,
                overridden: row.overridden,
                disabled: row.disabled,
                disabledByGlobal: row.disabledByGlobal,
                valid: row.valid,
                ...(row.invalidReason != null ? { invalidReason: coreT(row.invalidReason) } : {}),
                effective: row.effective,
            })));
        });
    },

    async insert(req: SkillsInsertRequest): Promise<IpcResult<void>> {
        return IpcResults.from(async () => {
            const built = await DesktopRuntimeSingleton.get();
            if (!built.ok) return Result.err(built.error);
            let source: SkillInsertParams["source"];
            if (req.source.kind === "zip") {
                source = { kind: "zip", bytes: req.source.bytes };
            } else {
                source = { kind: "doc", ...(req.source.bodyVariant != null ? { bodyVariant: req.source.bodyVariant } : {}) };
            }
            return built.value.skills().insert({
                location: toSkillLocation(req.location),
                description: req.description,
                ...(req.displayName != null ? { displayName: req.displayName } : {}),
                source,
            });
        });
    },

    async update(req: SkillsUpdateRequest): Promise<IpcResult<void>> {
        return IpcResults.from(async () => {
            const built = await DesktopRuntimeSingleton.get();
            if (!built.ok) return Result.err(built.error);
            const changes: SkillChanges = {
                location: toSkillLocation(req.location),
                ...(req.newName != null ? { newName: req.newName } : {}),
                ...(req.description != null ? { description: req.description } : {}),
                ...(req.displayName != null ? { displayName: req.displayName } : {}),
                ...(req.disabled != null ? { disabled: req.disabled } : {}),
                ...(req.moveTo != null ? { moveTo: { domain: req.moveTo.domain, ...(req.moveTo.projectId != null ? { projectId: req.moveTo.projectId } : {}) } } : {}),
                ...(req.source != null ? { source: req.source } : {}),
            };
            return built.value.skills().updateByParams(changes);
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

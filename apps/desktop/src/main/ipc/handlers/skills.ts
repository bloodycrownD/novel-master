/**
 * Skills IPC handlers：直调 runtime `skills()`（SkillService 端口）。
 *
 * 已知失败沿 `Result` 到达、未知异常就地转码，统一经 `toIpcResult`
 * 的 thunk 形态收口（错误通道迁移四期）。
 */
import type {
    EffectiveSkillDto,
    IpcResult,
    SkillImportOutcomeDto,
    SkillListItemDto,
    SkillRefDto,
    SkillZipPreviewDto,
    SkillsAssertCreateNameRequest,
    SkillsCreateDocRequest,
    SkillsDeleteRequest,
    SkillsEffectiveRequest,
    SkillsImportZipRequest,
    SkillsListRequest,
    SkillsMoveRequest,
    SkillsPreviewZipRequest,
    SkillsReadRequest,
    SkillsReadResponse,
    SkillsToggleRequest,
    SkillsUpdateInfoRequest,
    SkillsWriteRequest,
} from "../../../../shared/ipc-types.js";
import { Outcome, Result, type AppError } from "@novel-master/core/common";
import { AssertionError } from "@novel-master/core/common";
import type { SkillListItem, SkillListScope, SkillLocation } from "@novel-master/core/service/skills";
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
    async list(req: SkillsListRequest): Promise<IpcResult<SkillListItemDto[]>> {
        return IpcResults.from(async () => {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return Result.err(built.error);
            const rt = built.value;
            const scope: SkillListScope = req.domain === "global" ? "global" : { projectId: req.projectId ?? "" };
            // listSkills 走 Outcome：failed 归 Result.err；本 handler 不注入 hooks，
            // cancelled/replaced 不可达，命中即不变量破坏（断言而非取消语义）。
            // 显式标注 R（与 core skill-tool 同款）：否则轮询式推断会把 completed 分支的
            // `Result<T, never>` 当成唯一候选，failed 分支被误判为不可赋值。
            const listed = Outcome.match<SkillListItem[], Result<SkillListItem[], AppError>>(await rt.skills().listSkills(scope), {
                completed: (items) => Result.ok(items),
                cancelled: () => {
                    // nm-throw: keep — 本项目编程错误约定：不变量破坏（本 handler 不注入 hooks，cancelled 不可达，代码写错才可达），按总纲走 AssertionError，不占产品码，依赖方 IpcResults.from 的兜底转码收口
                    throw new AssertionError("Skills.list 未注入 hooks，listSkills 不应产生 cancelled");
                },
                replaced: () => {
                    // nm-throw: keep — 本项目编程错误约定：不变量破坏（同上，replaced 不可达），按总纲走 AssertionError，不占产品码，依赖方 IpcResults.from 的兜底转码收口
                    throw new AssertionError("Skills.list 未注入 hooks，listSkills 不应产生 replaced");
                },
                failed: (error) => Result.err(error),
            });
            return listed.map((items) => items.map((item) => ({
                name: item.name,
                displayName: item.displayName ?? null,
                description: item.description,
                domain: item.domain,
                valid: item.valid,
                ...(item.invalidReason != null ? { invalidReason: coreT(item.invalidReason) } : {}),
                enabled: item.enabled,
                files: [...item.files],
            })));
        });
    },

    async effective(req: SkillsEffectiveRequest): Promise<IpcResult<EffectiveSkillDto[]>> {
        return IpcResults.from(async () => {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return Result.err(built.error);
            const rt = built.value;
            const effective = await rt.skills().effectiveSkills(req.projectId);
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

    async read(req: SkillsReadRequest): Promise<IpcResult<SkillsReadResponse>> {
        return IpcResults.from(async () => {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return Result.err(built.error);
            const rt = built.value;
            const file = await rt.skills().readSkillFile(req.domain, req.name, req.path, req.projectId);
            return file.map((f) => ({
                domain: f.domain,
                name: f.name,
                path: f.path,
                content: f.content,
                version: f.version,
            }));
        });
    },

    async write(req: SkillsWriteRequest): Promise<IpcResult<{ version: number }>> {
        return IpcResults.from(async () => {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return Result.err(built.error);
            const rt = built.value;
            return rt.skills().writeSkillFile({ domain: req.domain, name: req.name, path: req.path, content: req.content, projectId: req.projectId });
        });
    },

    async toggle(req: SkillsToggleRequest): Promise<IpcResult<void>> {
        return IpcResults.from(async () => {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return Result.err(built.error);
            const rt = built.value;
            // 与 list handler 同款形态：project 域空 projectId 不在此兜底成合法行为，
            // 原样透传，由 core setDisabled 入口拒绝（SKILL_MISSING_PROJECT_ID）。
            const scope: SkillListScope = req.domain === "global" ? "global" : { projectId: req.projectId ?? "" };
            return rt.skills().setDisabled(scope, req.name, req.disabled);
        });
    },

    async remove(req: SkillsDeleteRequest): Promise<IpcResult<void>> {
        return IpcResults.from(async () => {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return Result.err(built.error);
            const rt = built.value;
            return rt.skills().deleteSkill(toSkillLocation(req));
        });
    },

    /** 新建前保留名校验（D2② 门独立暴露）：拒绝时 message 已是中文文案。 */
    async assertCreateName(req: SkillsAssertCreateNameRequest): Promise<IpcResult<void>> {
        return IpcResults.from(async () => {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return Result.err(built.error);
            const rt = built.value;
            return rt.skills().assertSkillNameNotReservedForCreate(req.domain, req.name, req.projectId);
        });
    },

    /** 编辑技能信息（改名 + 展示名 + 描述同一提交）：错误码与中文文案透传。 */
    async updateInfo(req: SkillsUpdateInfoRequest): Promise<IpcResult<void>> {
        return IpcResults.from(async () => {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return Result.err(built.error);
            const rt = built.value;
            return rt.skills().updateSkillInfo(toSkillLocation(req), {
                ...(req.newName != null ? { newName: req.newName } : {}),
                ...(req.displayName != null ? { displayName: req.displayName } : {}),
                ...(req.description != null ? { description: req.description } : {}),
            });
        });
    },

    /** 跨范围移动技能（全局 ↔ 项目、项目 A → 项目 B）：错误码与中文文案透传。 */
    async move(req: SkillsMoveRequest): Promise<IpcResult<void>> {
        return IpcResults.from(async () => {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return Result.err(built.error);
            const rt = built.value;
            return rt.skills().moveSkill(toSkillLocation(req), {
                domain: req.to.domain,
                ...(req.to.projectId != null ? { projectId: req.to.projectId } : {}),
            });
        });
    },

    /** 技能 zip 预检（只读不落盘；`skillMd == null` 即 zip 根缺 SKILL.md）。 */
    async previewZip(req: SkillsPreviewZipRequest): Promise<IpcResult<SkillZipPreviewDto>> {
        return IpcResults.from(async () => {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return Result.err(built.error);
            const rt = built.value;
            return rt.skills().previewSkillZip(req.bytes);
        });
    },

    /** 技能 zip 导入创建：查重/保留名门/技能根 join/落盘/front matter 重写全在 core importSkillZip 编排内。 */
    async importZip(req: SkillsImportZipRequest): Promise<IpcResult<SkillImportOutcomeDto>> {
        return IpcResults.from(async () => {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return Result.err(built.error);
            const rt = built.value;
            return rt.skills().importSkillZip({
                domain: req.domain,
                ...(req.projectId != null ? { projectId: req.projectId } : {}),
                bytes: req.bytes,
                name: req.name,
                description: req.description,
            });
        });
    },

    /** 新建技能文档（SKILL.md 模板落盘）：查重与模板构建全在 core createSkillDoc 编排内，变体缺省 desktop。 */
    async createDoc(req: SkillsCreateDocRequest): Promise<IpcResult<SkillImportOutcomeDto>> {
        return IpcResults.from(async () => {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return Result.err(built.error);
            const rt = built.value;
            return rt.skills().createSkillDoc({
                domain: req.domain,
                ...(req.projectId != null ? { projectId: req.projectId } : {}),
                name: req.name,
                description: req.description,
            });
        });
    },
} as const;

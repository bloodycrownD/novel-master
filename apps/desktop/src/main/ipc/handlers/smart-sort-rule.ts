/**
 * 智能排序规则 IPC handlers。
 *
 * 各 handler 收成 `toIpcResult` 的 thunk 形态并转调 `rt.smartSortRule`
 * （core `SmartSortRuleService`）；已知失败沿 `Result` 到达、未知异常
 * 就地转码。
 */
import type {
    IpcResult,
    SmartSortRuleCreateRequest,
    SmartSortRuleDeleteBatchRequest,
    SmartSortRuleDto,
    SmartSortRuleIdRequest,
    SmartSortRuleMatchRequest,
    SmartSortRuleMatchResultDto,
    SmartSortRuleReorderRequest,
    SmartSortRuleSetEnabledBatchRequest,
    SmartSortRuleSetEnabledRequest,
    SmartSortRuleUpdateRequest,
} from "../../../../shared/ipc-types.js";
import { type AppError, Result } from "@novel-master/core/common";
import { coreT } from "../../../../shared/logic/core-i18n.js";
import { DesktopRuntimeSingleton } from "../../runtime/desktop-runtime-singleton.js";
import { IpcResults } from "../ipc-result.js";

export const SmartSortRule = {
    async list(): Promise<IpcResult<SmartSortRuleDto[]>> {
        return IpcResults.from(async () => {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行，就地短路。
            if (!built.ok) return Result.err(built.error);
            const rt = built.value;
            const listed = await rt.smartSortRule.queryByParams({});
            return listed.map((rules) => rules as SmartSortRuleDto[]);
        });
    },

    async create(req: SmartSortRuleCreateRequest): Promise<IpcResult<SmartSortRuleDto>> {
        return IpcResults.from(async () => {
            const built = await DesktopRuntimeSingleton.get();
            if (!built.ok) return Result.err(built.error);
            const rt = built.value;
            const patch = {
                name: req.name,
                pattern: req.pattern,
                ...(req.flags != null ? { flags: req.flags } : {}),
                ...(req.captureKind != null ? { captureKind: req.captureKind } : {}),
                ...(req.description != null ? { description: req.description } : {}),
                ...(req.enabled != null ? { enabled: req.enabled } : {}),
            };
            const rule = await rt.smartSortRule.insert(patch);
            return rule.map((value) => value as SmartSortRuleDto);
        });
    },

    async update(req: SmartSortRuleUpdateRequest): Promise<IpcResult<void>> {
        return IpcResults.from(async () => {
            const built = await DesktopRuntimeSingleton.get();
            if (!built.ok) return Result.err(built.error);
            const rt = built.value;
            const updated = await rt.smartSortRule.updateByParams({ ids: [req.id], ...req.patch, updatedAtMs: Date.now() });
            return updated.map(() => undefined);
        });
    },

    async remove(req: SmartSortRuleIdRequest): Promise<IpcResult<void>> {
        return IpcResults.from(async () => {
            const built = await DesktopRuntimeSingleton.get();
            if (!built.ok) return Result.err(built.error);
            const rt = built.value;
            const removed = await rt.smartSortRule.deleteByParams({ ids: [req.id] });
            return removed.map(() => undefined);
        });
    },

    async deleteBatch(req: SmartSortRuleDeleteBatchRequest): Promise<IpcResult<void>> {
        return IpcResults.from(async () => {
            const built = await DesktopRuntimeSingleton.get();
            if (!built.ok) return Result.err(built.error);
            const rt = built.value;
            const removed = await rt.smartSortRule.deleteByParams({ ids: req.ids });
            return removed.map(() => undefined);
        });
    },

    async setEnabled(req: SmartSortRuleSetEnabledRequest): Promise<IpcResult<void>> {
        return IpcResults.from(async () => {
            const built = await DesktopRuntimeSingleton.get();
            if (!built.ok) return Result.err(built.error);
            const rt = built.value;
            const updated = await rt.smartSortRule.setEnabledByParams({ ids: [req.id], enabled: req.enabled });
            return updated.map(() => undefined);
        });
    },

    async setEnabledBatch(req: SmartSortRuleSetEnabledBatchRequest): Promise<IpcResult<void>> {
        return IpcResults.from(async () => {
            const built = await DesktopRuntimeSingleton.get();
            if (!built.ok) return Result.err(built.error);
            const rt = built.value;
            const updated = await rt.smartSortRule.setEnabledByParams({ ids: req.ids, enabled: req.enabled });
            return updated.map(() => undefined);
        });
    },

    async reorder(req: SmartSortRuleReorderRequest): Promise<IpcResult<void>> {
        return IpcResults.from(async () => {
            const built = await DesktopRuntimeSingleton.get();
            if (!built.ok) return Result.err(built.error);
            return built.value.smartSortRule.reorderByIds(req.orderedIds);
        });
    },

    async resetDefaults(): Promise<IpcResult<void>> {
        return IpcResults.from(async () => {
            const built = await DesktopRuntimeSingleton.get();
            if (!built.ok) return Result.err(built.error);
            return built.value.smartSortRule.resetDefaults();
        });
    },

    /**
     * 正则匹配测试：一行转调 `rt.smartSortRule.matchPattern`。tuple 在 core 侧是
     * MessageLike（fixed 档为 label descriptor）；DTO 契约是 string，翻译发生在 IPC
     * 边界（main 侧 coreT），renderer 直接渲染。非法正则是合法测试结局：data 内联
     * ok:false + error，不升格为 IPC 错误。
     */
    async match(req: SmartSortRuleMatchRequest): Promise<IpcResult<SmartSortRuleMatchResultDto>> {
        return IpcResults.from(async (): Promise<Result<SmartSortRuleMatchResultDto, AppError>> => {
            const built = await DesktopRuntimeSingleton.get();
            if (!built.ok) return Result.err(built.error);
            const result = built.value.smartSortRule.matchPattern({ pattern: req.pattern, flags: req.flags, text: req.text, captureKind: req.captureKind ?? "smart" });
            if (!result.ok) return Result.ok({ ok: false as const, error: result.error });
            return Result.ok({
                ok: true as const,
                matches: result.matches.map((m) => ({ ...m, tuple: m.tuple == null ? null : coreT(m.tuple) })),
            });
        });
    },
} as const;

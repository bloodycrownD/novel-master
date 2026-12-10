/**
 * Agent registry CRUD IPC handlers（R1/§一表 1-5 改体：编排住核心
 * AgentRegistryService，handler 只做一行转调 + 平台对话框编排）。
 */
import { Errors } from "@novel-master/core/common";
import { Result } from "@novel-master/core/common";
import type {
    AgentRegistryAssessStoredConfigRequest,
    AgentRegistryCreateBlankRequest,
    AgentRegistryDefaultDefinitionRequest,
    AgentRegistryDeleteRequest,
    AgentRegistryGetRequest,
    AgentRegistryGetResponse,
    AgentRegistryListItemDto,
    AgentRegistryUpdateRequest,
    AgentRegistryUpsertRequest,
    AgentRegistryValidatePromptLayoutRequest,
    AgentYamlExportRequest,
    AgentYamlImportRequest,
    AgentDefinitionPlain,
    IpcResult,
    StoredConfigHealthDto,
    StoredConfigLabelsDto,
} from "../../../../shared/ipc-types.js";
import { DesktopRuntimeSingleton } from "../../runtime/desktop-runtime-singleton.js";
import { YamlShared } from "../../services/yaml-shared.js";
import { FormatIpcError } from "../ipc-error.js";
import { IpcResults } from "../ipc-result.js";
import { StoredConfigHealthMapper } from "./stored-config-health-dto.js";
import { BrowserWindow } from "electron";

export const AgentRegistry = {
    async list(): Promise<IpcResult<AgentRegistryListItemDto[]>> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return { ok: false, error: FormatIpcError.format(built.error) };
            const rt = built.value;
            // 文件化清单（变更点 37）：registry.list 含 invalid 条目（坏文件降级），
            // listAgentIds 排除 invalid——管理页「损坏标记 + 允许删除损坏文件」
            // 契约必须走本口（§3.4）。
            const entries = await rt.agentRegistry.list(undefined);
            const rows: AgentRegistryListItemDto[] = entries.map((entry) => {
                const agentId = entry.fileName;
                if (entry.kind === "invalid") {
                    return {
                        agentId,
                        name: agentId,
                        invalid: { code: "broken_wire", message: entry.reason },
                        decodeError: entry.reason,
                    };
                }
                // valid 行从定义带出 mode；缺省时不写字段（JSON 序列化天然丢弃），
                // 保持「未填写 = 双边显示」语义。
                return {
                    agentId,
                    name: entry.def.name?.trim() || agentId,
                    ...(entry.def.mode != null ? { mode: entry.def.mode } : {}),
                };
            });
            return { ok: true, data: rows };
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },

    async get(req: AgentRegistryGetRequest): Promise<IpcResult<AgentRegistryGetResponse>> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return { ok: false, error: FormatIpcError.format(built.error) };
            const rt = built.value;
            const raw = await rt.agentRegistry.getRawWire(req.agentId);
            if (raw == null) {
                return {
                    ok: false,
                    error: {
                        code: "AGENT_NOT_FOUND",
                        message: `agent not found: ${req.agentId}`,
                    },
                };
            }
            // §一表 2：双形态甄别收核心（assessStoredConfig），handler 只转调。
            const health = StoredConfigHealthMapper.toDto(rt.agentRegistry.assessStoredConfig(raw));
            return { ok: true, data: { ...health, wire: raw } };
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },

    async upsert(req: AgentRegistryUpsertRequest): Promise<IpcResult<void>> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return { ok: false, error: FormatIpcError.format(built.error) };
            const rt = built.value;
            // §一表 5：registeredToolNames 参数内化删除，探针名单 core 在方法体内部自算。
            const def = req.definition as Parameters<typeof rt.agentRegistry.upsert>[1];
            return IpcResults.from(await rt.agentRegistry.upsert(req.agentId, def));
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },

    async update(req: AgentRegistryUpdateRequest): Promise<IpcResult<void>> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return { ok: false, error: FormatIpcError.format(built.error) };
            const rt = built.value;
            const patch = req.patch as Parameters<typeof rt.agentRegistry.update>[1];
            const updated = await rt.agentRegistry.update(req.agentId, patch);
            if (!updated.ok) return IpcResults.err(FormatIpcError.format(updated.error));
            return { ok: true, data: undefined };
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },

    async remove(req: AgentRegistryDeleteRequest): Promise<IpcResult<void>> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return { ok: false, error: FormatIpcError.format(built.error) };
            const rt = built.value;
            const deleted = await rt.agentRegistry.delete(req.agentId);
            if (!deleted.ok) return IpcResults.err(FormatIpcError.format(deleted.error));
            return { ok: true, data: undefined };
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },

    // R1 新建空白：起名去重 + 默认模板 + mode 透传全在核心编排成员里，handler 只转调。
    async createBlank(req?: AgentRegistryCreateBlankRequest): Promise<IpcResult<{ agentId: string }>> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return { ok: false, error: FormatIpcError.format(built.error) };
            const saved = await built.value.agentRegistry.createBlank(req?.mode != null ? { mode: req.mode } : {});
            if (!saved.ok) return { ok: false, error: FormatIpcError.format(saved.error) };
            return { ok: true, data: { agentId: saved.value.agentId } };
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },

    // R1 导出：取定义 + 编码 + 文件名在核心编排成员里，另存框留在宿主。
    async exportYaml(req: AgentYamlExportRequest): Promise<IpcResult<"saved" | "cancelled">> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return { ok: false, error: FormatIpcError.format(built.error) };
            const encoded = await built.value.agentRegistry.exportYaml(req.agentId);
            if (!encoded.ok) return { ok: false, error: FormatIpcError.format(encoded.error) };
            const result = await YamlShared.exportWithDialog(encoded.value.yaml, encoded.value.fileName, BrowserWindow.getFocusedWindow());
            return { ok: true, data: result };
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },

    async importYaml(req: AgentYamlImportRequest): Promise<IpcResult<"imported" | "cancelled">> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return { ok: false, error: FormatIpcError.format(built.error) };
            const rt = built.value;
            // 原 importAgentYamlWithDialog 内联：consume 回调与 mobile 同通道（Result），
            // 已知失败过 Errors.normalizeYaml 贴标签回传（红线 R8：文案映射留在宿主）。
            // nm-style: keep-local — 具名回调是 importYamlWithDialog 多行实参拆 VARDECL 的唯一出路；内联回调用点会让 consume 回调与窗口实参跨行（check-signatures ARGS），规则互斥（同 llm-sse-transport 先例）。
            // nm-style: keep-closure — 单调用点 + importWithDialog consume 契约要求 yaml 末参回调形态，提升后一行 wrapper 不可免，收益为负。
            const importAgentFromYaml = async (yaml: string) => {
                try {
                    const imported = await rt.agentRegistry.importYaml({ agentId: req.agentId, yaml });
                    if (!imported.ok) return Result.err(Errors.normalizeYaml(imported.error, "Agent YAML 无效"));
                    return Result.ok(undefined);
                } catch (error) {
                    // registry/校验链的意外抛出同样贴标签后走 Result；已贴标签的产物不会二次进入本分支
                    // （本回调不再 throw 已知失败），故无需旧的「前缀已存在则放行」守卫。
                    return Result.err(Errors.normalizeYaml(error, "Agent YAML 无效"));
                }
            };
            const win = BrowserWindow.getFocusedWindow();
            const result = await YamlShared.importWithDialog(importAgentFromYaml, win);
            // import 通道与 mobile 一致走 Result：已知失败就地转码，未知异常仍由 catch 兜。
            if (!result.ok) return { ok: false, error: FormatIpcError.format(result.error) };
            return { ok: true, data: result.value };
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },

    // §2.3 四新端点（全部一行转调核心成员）。
    async assessStoredConfig(req: AgentRegistryAssessStoredConfigRequest): Promise<IpcResult<StoredConfigHealthDto<AgentDefinitionPlain>>> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            if (!built.ok) return { ok: false, error: FormatIpcError.format(built.error) };
            const health = StoredConfigHealthMapper.toDto(built.value.agentRegistry.assessStoredConfig(req.definition));
            return { ok: true, data: health };
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },

    async storedConfigLabels(): Promise<IpcResult<StoredConfigLabelsDto>> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            if (!built.ok) return { ok: false, error: FormatIpcError.format(built.error) };
            const labels = built.value.agentRegistry.storedConfigLabels();
            // descriptor 原样包（两端自译）；函数成员 invalidReason 展平成三键映射过 IPC。
            return {
                ok: true,
                data: {
                    invalidReason: {
                        outdated_version: labels.invalidReason("outdated_version"),
                        removed_feature: labels.invalidReason("removed_feature"),
                        broken_wire: labels.invalidReason("broken_wire"),
                    },
                    invalidTitle: labels.invalidTitle,
                    reasonOutdatedVersion: labels.reasonOutdatedVersion,
                    reasonRemovedFeature: labels.reasonRemovedFeature,
                    reasonBrokenWire: labels.reasonBrokenWire,
                    eventsRestoreAndSave: labels.eventsRestoreAndSave,
                    eventsClearAndSave: labels.eventsClearAndSave,
                    agentDelete: labels.agentDelete,
                    agentOverwriteDefault: labels.agentOverwriteDefault,
                    agentBack: labels.agentBack,
                    needsRepair: labels.needsRepair,
                    configInvalid: labels.configInvalid,
                },
            };
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },

    async defaultDefinition(req?: AgentRegistryDefaultDefinitionRequest): Promise<IpcResult<AgentDefinitionPlain>> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            if (!built.ok) return { ok: false, error: FormatIpcError.format(built.error) };
            const def = built.value.agentRegistry.defaultDefinition(req?.preservedName);
            return { ok: true, data: def };
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },

    async validatePromptLayout(req: AgentRegistryValidatePromptLayoutRequest): Promise<IpcResult<AgentRegistryValidatePromptLayoutRequest["layout"]>> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            if (!built.ok) return { ok: false, error: FormatIpcError.format(built.error) };
            // 校验失败沿 Result 上行（错误由 FormatIpcError 就地译成用户文案）。
            return IpcResults.from(built.value.agentRegistry.validatePromptLayout(req.layout));
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },
} as const;

/**
 * Agent 定义 IPC handlers（编排住核心 AgentService 与 model/agent 纯逻辑，
 * handler 只做实体到 DTO 的编解码 + 平台对话框编排）。
 */
import { AppError, Errors } from "@novel-master/core/common";
import { Result } from "@novel-master/core/common";
import {
    AGENT_LIST_LABELS,
    Agent,
    AgentDefault,
    AgentDefinitionWire,
    AgentPromptLayoutValidator,
    AgentYamlCodec,
    STORED_CONFIG_LABELS,
    StoredConfigLabels,
} from "@novel-master/core/model/agent";
import type { AgentDefinition } from "@novel-master/core/model/agent";
import type {
    AgentDto,
    AgentRegistryAssessStoredConfigRequest,
    AgentRegistryCreateBlankRequest,
    AgentRegistryDefaultDefinitionRequest,
    AgentRegistryDeleteRequest,
    AgentRegistryGetRequest,
    AgentRegistryGetResponse,
    AgentRegistryInsertRequest,
    AgentRegistryUpdateRequest,
    AgentRegistryValidatePromptLayoutRequest,
    AgentYamlExportRequest,
    AgentYamlImportRequest,
    IpcResult,
    StoredConfigHealthDto,
    StoredConfigLabelsDto,
} from "../../../../shared/ipc-types.js";
import { AgentDtoCodec } from "../../../../shared/logic/agent.js";
import { DesktopRuntimeSingleton } from "../../runtime/desktop-runtime-singleton.js";
import { YamlShared } from "../../services/yaml-shared.js";
import { FormatIpcError } from "../ipc-error.js";
import { IpcResults } from "../ipc-result.js";
import { StoredConfigHealthMapper } from "./stored-config-health-dto.js";
import { BrowserWindow } from "electron";

export const AgentRegistry = {
    async list(): Promise<IpcResult<AgentDto[]>> {
        return IpcResults.from(async () => {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) {
                return Result.err(built.error);
            }
            const rt = built.value;
            // 项目视角合并清单（含坏文件降级条目），管理页「损坏标记 + 允许删除坏文件」
            // 契约直接消费 Agent 实体快照。
            const merged = await rt.agentService.queryMergedByProjectId(undefined);
            if (!merged.ok) {
                return Result.err(merged.error);
            }
            return Result.ok(merged.value.map((agent) => AgentDtoCodec.to(agent)));
        });
    },

    async get(req: AgentRegistryGetRequest): Promise<IpcResult<AgentRegistryGetResponse>> {
        return IpcResults.from(async () => {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) {
                return Result.err(built.error);
            }
            const rt = built.value;
            const found = await rt.agentService.queryByParams({ layer: "global", id: req.agentId });
            if (!found.ok) {
                return Result.err(found.error);
            }
            const agent = found.value[0];
            // invalid 条目同样返回实体快照（带 invalidReason / source），UI 据此展示失效面板。
            return agent == null ? Result.err(new AppError("AGENT_NOT_FOUND", { agentId: req.agentId })) : Result.ok(AgentDtoCodec.to(agent));
        });
    },

    async insert(req: AgentRegistryInsertRequest): Promise<IpcResult<void>> {
        return IpcResults.from(async () => {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) {
                return Result.err(built.error);
            }
            return built.value.agentService.insert(AgentDtoCodec.from(req.agent));
        });
    },

    async update(req: AgentRegistryUpdateRequest): Promise<IpcResult<void>> {
        return IpcResults.from(async () => {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) {
                return Result.err(built.error);
            }
            return built.value.agentService.updateByParams(req.location, AgentDtoCodec.from(req.agent));
        });
    },

    async remove(req: AgentRegistryDeleteRequest): Promise<IpcResult<void>> {
        return IpcResults.from(async () => {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) {
                return Result.err(built.error);
            }
            return built.value.agentService.deleteByParams(req);
        });
    },

    // 新建空白：起名去重 + 默认模板 + mode 透传全在核心服务里，handler 只转调。
    async createBlank(req?: AgentRegistryCreateBlankRequest): Promise<IpcResult<{ agentId: string }>> {
        return IpcResults.from(async () => {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) {
                return Result.err(built.error);
            }
            const saved = await built.value.agentService.createBlank(req?.mode != null ? { mode: req.mode } : {});
            if (!saved.ok) {
                return Result.err(saved.error);
            }
            return Result.ok({ agentId: saved.value.agentId });
        });
    },

    // 导出：取定义 + 编码，另存框留在宿主。
    async exportYaml(req: AgentYamlExportRequest): Promise<IpcResult<"saved" | "cancelled">> {
        return IpcResults.from(async () => {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) {
                return Result.err(built.error);
            }
            const def = await built.value.agentService.getByProjectId(undefined, req.agentId);
            if (!def.ok) {
                return Result.err(def.error);
            }
            const encoded = AgentYamlCodec.encode(def.value);
            if (!encoded.ok) {
                return Result.err(encoded.error);
            }
            const result = await YamlShared.exportWithDialog(encoded.value, `${req.agentId}.agent.yaml`, BrowserWindow.getFocusedWindow());
            return Result.ok(result);
        });
    },

    async importYaml(req: AgentYamlImportRequest): Promise<IpcResult<"imported" | "cancelled">> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return { ok: false, error: FormatIpcError.format(built.error) };
            const rt = built.value;
            // 导入：YAML decode（含布局校验）→ 构建 Agent 实体 → 落盘；错误文案映射留在宿主。
            // nm-style: keep-local — 具名回调是 importWithDialog 多行实参拆 VARDECL 的唯一出路；内联回调用点会让 consume 回调与窗口实参跨行（check-signatures ARGS），规则互斥（同 llm-sse-transport 先例）。
            // nm-style: keep-closure — 单调用点 + importWithDialog consume 契约要求 yaml 末参回调形态，提升后一行 wrapper 不可免，收益为负。
            const importAgentFromYaml = async (yaml: string): Promise<Result<void, Error>> => {
                try {
                    const decoded = AgentYamlCodec.decode(yaml);
                    if (decoded.ok) {
                        const imported = await rt.agentService.insert(new Agent(req.agentId, "global", null, 0, yaml, decoded));
                        return imported.ok ? Result.ok(undefined) : Result.err(Errors.normalizeYaml(imported.error, "Agent YAML 无效"));
                    }
                    return Result.err(Errors.normalizeYaml(decoded.error, "Agent YAML 无效"));
                } catch (error) {
                    // 校验链的意外抛出同样贴标签后走 Result；已贴标签的产物不会二次进入本分支。
                    return Result.err(Errors.normalizeYaml(error, "Agent YAML 无效"));
                }
            };
            const win = BrowserWindow.getFocusedWindow();
            const result = await YamlShared.importWithDialog(importAgentFromYaml, win);
            // import 通道已知失败就地转码，未知异常仍由 catch 兜。
            if (!result.ok) return { ok: false, error: FormatIpcError.format(result.error) };
            return { ok: true, data: result.value };
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },

    // 纯逻辑端点（model/agent 收口后不再经过 runtime）。
    async assessStoredConfig(req: AgentRegistryAssessStoredConfigRequest): Promise<IpcResult<StoredConfigHealthDto<AgentDefinition>>> {
        return IpcResults.from(async () => {
            return Result.ok(StoredConfigHealthMapper.toDto(AgentDefinitionWire.resolveFromStorage(req.definition)));
        });
    },

    async storedConfigLabels(): Promise<IpcResult<StoredConfigLabelsDto>> {
        return IpcResults.from(async () => {
            const labels = {
                invalidReason: {
                    outdated_version: StoredConfigLabels.invalidReason("outdated_version"),
                    removed_feature: StoredConfigLabels.invalidReason("removed_feature"),
                    broken_wire: StoredConfigLabels.invalidReason("broken_wire"),
                },
                ...STORED_CONFIG_LABELS,
                needsRepair: AGENT_LIST_LABELS.needsRepair,
                configInvalid: AGENT_LIST_LABELS.configInvalid,
            } satisfies StoredConfigLabelsDto;
            return Result.ok(labels);
        });
    },

    async defaultDefinition(req?: AgentRegistryDefaultDefinitionRequest): Promise<IpcResult<AgentDefinition>> {
        return IpcResults.from(async () => {
            return Result.ok(AgentDefault.build(req?.preservedName ?? ""));
        });
    },

    async validatePromptLayout(req: AgentRegistryValidatePromptLayoutRequest): Promise<IpcResult<AgentRegistryValidatePromptLayoutRequest["layout"]>> {
        return IpcResults.from(async () => {
            return AgentPromptLayoutValidator.validate(req.layout);
        });
    },
} as const;

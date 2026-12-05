/**
 * Agent registry CRUD IPC handlers.
 */
import { BuiltinTools, ToolRegistry } from "@novel-master/core";
import { AgentDefinitionValidator, AgentYamlCodec } from "@novel-master/core/agent";
import { Errors } from "@novel-master/core/common";
import { Result } from "@novel-master/core/errors";
import * as configForms from "../../../../shared/config-forms/agent.js";
import { AgentDefinitionWire } from "@novel-master/core/stored-config-validity";
import type {
    AgentRegistryCreateBlankRequest,
    AgentRegistryDeleteRequest,
    AgentRegistryGetRequest,
    AgentRegistryGetResponse,
    AgentRegistryListItemDto,
    AgentRegistryUpdateRequest,
    AgentRegistryUpsertRequest,
    AgentYamlExportRequest,
    AgentYamlImportRequest,
    IpcResult,
} from "../../../../shared/ipc-types.js";
import { DesktopRuntimeSingleton } from "../../runtime/desktop-runtime-singleton.js";
import { YamlShared } from "../../services/yaml-shared.js";
import { FormatIpcError } from "../ipc-error.js";
import { IpcResults } from "../ipc-result.js";
import { StoredConfigHealthMapper } from "./stored-config-health-dto.js";
import { BrowserWindow } from "electron";

export namespace AgentRegistry {
    export async function list(): Promise<IpcResult<AgentRegistryListItemDto[]>> {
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
    }

    export async function get(req: AgentRegistryGetRequest): Promise<IpcResult<AgentRegistryGetResponse>> {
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
            const health = StoredConfigHealthMapper.toDto(AgentDefinitionWire.assess(raw));
            return { ok: true, data: { ...health, wire: raw } };
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    }

    export async function upsert(req: AgentRegistryUpsertRequest): Promise<IpcResult<void>> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return { ok: false, error: FormatIpcError.format(built.error) };
            const rt = built.value;
            const probe = new ToolRegistry();
            BuiltinTools.register(probe);
            const def = req.definition as Parameters<typeof rt.agentRegistry.upsert>[1];
            const opts = { registeredToolNames: probe.list() };
            return IpcResults.from(await rt.agentRegistry.upsert(req.agentId, def, opts));
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    }

    export async function update(req: AgentRegistryUpdateRequest): Promise<IpcResult<void>> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return { ok: false, error: FormatIpcError.format(built.error) };
            const rt = built.value;
            const probe = new ToolRegistry();
            BuiltinTools.register(probe);
            const patch = req.patch as Parameters<typeof rt.agentRegistry.update>[1];
            const opts = { registeredToolNames: probe.list() };
            const updated = await rt.agentRegistry.update(req.agentId, patch, opts);
            if (!updated.ok) return IpcResults.err(FormatIpcError.format(updated.error));
            return { ok: true, data: undefined };
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    }

    export async function remove(req: AgentRegistryDeleteRequest): Promise<IpcResult<void>> {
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
    }

    export async function createBlank(req?: AgentRegistryCreateBlankRequest): Promise<IpcResult<{ agentId: string }>> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return { ok: false, error: FormatIpcError.format(built.error) };
            const rt = built.value;
            const agentId = `agent-${Date.now()}`;
            const probe = new ToolRegistry();
            BuiltinTools.register(probe);
            const defaultPrompts = configForms.createDefaultAgentEditorPrompts();
            // 起名查重吃文件化清单的展示名（valid 取 def.name；invalid 无可靠展示名
            // 回退文件名——allocateAgentDisplayName 的注释契约）。listAgentIds 只有
            // 身份 id，取不到展示名会让 agent1 撞现存重名被 AGENT_DUPLICATE_NAME 拒。
            const slots = (await rt.agentRegistry.list(undefined)).map((entry) => ({
                id: entry.fileName,
                name: entry.kind === "valid" ? entry.def.name : entry.fileName,
            }));
            const name = configForms.allocateAgentDisplayName(slots);
            const definition = {
                name,
                // 可选作用域随 tab 落库；请求体缺省 / undefined 时容忍（= 现行为不设 mode）。
                ...(req?.mode != null ? { mode: req.mode } : {}),
                runtime: { maxSteps: 20 },
                prompts: configForms.layoutFromFormInput(defaultPrompts),
            };
            const opts = { registeredToolNames: probe.list() };
            const saved = await rt.agentRegistry.upsert(agentId, definition, opts);
            if (!saved.ok) return { ok: false, error: FormatIpcError.format(saved.error) };
            return { ok: true, data: { agentId } };
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    }

    export async function exportYaml(req: AgentYamlExportRequest): Promise<IpcResult<"saved" | "cancelled">> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return { ok: false, error: FormatIpcError.format(built.error) };
            const rt = built.value;
            const def = await rt.agentRegistry.get(undefined, req.agentId);
            // registry 已知失败就地短路（与本 handler 上方 built 短路同款），未知异常仍由 catch 兜。
            if (!def.ok) return { ok: false, error: FormatIpcError.format(def.error) };
            const encoded = AgentYamlCodec.encode(def.value);
            if (!encoded.ok) return { ok: false, error: FormatIpcError.format(encoded.error) };
            const result = await YamlShared.exportWithDialog(encoded.value, `${req.agentId}.agent.yaml`, BrowserWindow.getFocusedWindow());
            return { ok: true, data: result };
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    }

    export async function importYaml(req: AgentYamlImportRequest): Promise<IpcResult<"imported" | "cancelled">> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return { ok: false, error: FormatIpcError.format(built.error) };
            const rt = built.value;
            // 原 importAgentYamlWithDialog 内联：consume 回调与 mobile 同通道（Result），
            // 已知失败过 Errors.normalizeYaml 贴标签回传。
            // nm-style: keep-local — 具名回调是 importYamlWithDialog 多行实参拆 VARDECL 的唯一出路；内联回调用点会让 consume 回调与窗口实参跨行（check-signatures ARGS），规则互斥（同 llm-sse-transport 先例）。
            // nm-style: keep-closure — 单调用点 + importWithDialog consume 契约要求 yaml 末参回调形态，提升后一行 wrapper 不可免，收益为负。
            const importAgentFromYaml = async (yaml: string) => {
                try {
                    const defR = AgentYamlCodec.decode(yaml);
                    if (!defR.ok) return Result.err(Errors.normalizeYaml(defR.error, "Agent YAML 无效"));
                    const def = defR.value;
                    const probe = new ToolRegistry();
                    BuiltinTools.register(probe);
                    const validation = await AgentDefinitionValidator.validate(def, { registeredToolNames: probe.list() });
                    if (!validation.ok) return Result.err(Errors.normalizeYaml(validation.error, "Agent YAML 无效"));
                    const saved = await rt.agentRegistry.upsert(req.agentId, def, { registeredToolNames: probe.list() });
                    if (!saved.ok) return Result.err(Errors.normalizeYaml(saved.error, "Agent YAML 无效"));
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
    }
}

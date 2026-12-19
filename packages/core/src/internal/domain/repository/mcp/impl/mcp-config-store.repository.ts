/**
 * MCP 配置存储实现（spec Step 4 / §七）：KKV 模块 `nm-mcp` 存归一配置列表与工具
 * 禁用表；仓储只管配置自己的行，密钥（bearer / headers / oauth）由管理器经密钥
 * 管理器读写，KKV 值里永不出现明文。
 *
 * 读路径容错归一（复用 McpConfigParser：损坏 JSON / 形状不认识回空列表、非法
 * 条目跳过、缺 enabled 视为启用）；写路径的可预期失败沿 `Result.err` 返回
 * （照 SearchConfig.createStore 先例，KKV infra 失败原样接力）。
 * `create` 是新建专用（id 撞名拒绝），`rename` 是换 ID 专用（只改配置行，密钥
 * 迁移由 rename-mcp-server 管理器编排），编辑 upsert 仍走 `save`。
 *
 * namespace 名没按文件名取 `McpConfigStore`（与 port 的接口撞名），按内容主体
 * 取 `McpConfigStoreFactory`，与 spec Step 8 的 `McpConnectionManagerFactory` 对齐。
 *
 * @module domain/repo/mcp/mcp-config-store
 */

import { Kkv, type KkvService } from "@/api/model/kkv/kkv.js";
import { McpConfigParser } from "@/internal/domain/component/mcp/mcp-server-config-parser.js";
import type { McpServerConfig } from "@/api/model/mcp/mcp-server-config.js";
import type { McpConfigStore, McpDisabledTools } from "@/internal/domain/repository/mcp/port/mcp-config-store.port.js";

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";

/** 工厂依赖：调用方注入 kkv 实例（desktop / mobile runtime 装配）。 */
export interface McpConfigStoreDeps {
    readonly kkv: KkvService;
}

/** 读全部归一配置：键缺失 → 空列表，损坏值由 parser 容错归一；infra 失败沿 err 接力。 */
const readConfigs = async (kkv: KkvService): Promise<Result<McpServerConfig[], AppError>> => {
    const raw = await Kkv.getOptional(kkv, McpConfigStoreFactory.KKV_MODULE, McpConfigStoreFactory.KEY_SERVERS);
    if (!raw.ok) return Result.err(raw.error);
    return Result.ok([...McpConfigParser.parse(raw.value)]);
};

/** 读每工具启停表：键缺失或损坏 → 空表（等价于全部工具启用）；infra 失败沿 err 接力。 */
const readDisabledTools = async (kkv: KkvService): Promise<Result<Record<string, string[]>, AppError>> => {
    const raw = await Kkv.getOptional(kkv, McpConfigStoreFactory.KKV_MODULE, McpConfigStoreFactory.KEY_DISABLED_TOOLS);
    if (!raw.ok) return Result.err(raw.error);
    return Result.ok(McpConfigParser.parseDisabledTools(raw.value));
};

export const McpConfigStoreFactory = {
    /** KKV 模块名（nm-search / nm-cloud-sync 命名先例）。 */
    KKV_MODULE: "nm-mcp",
    /** KKV 键：归一配置列表（单键存 `McpServerConfig[]`）。 */
    KEY_SERVERS: "servers",
    /** KKV 键：每工具启停表（`{ [serverId]: 被关掉的工具名[] }`）。 */
    KEY_DISABLED_TOOLS: "disabledTools",

    /** 构造 MCP 配置存储：绑定 kkv，读归一复用 McpConfigParser。 */
    create(deps: McpConfigStoreDeps): McpConfigStore {
        const { kkv } = deps;
        const { KKV_MODULE, KEY_SERVERS, KEY_DISABLED_TOOLS } = McpConfigStoreFactory;
        return {
            list() {
                return readConfigs(kkv);
            },
            async save(config) {
                const current = await readConfigs(kkv);
                if (!current.ok) return Result.err(current.error);
                const next = current.value.some((existing) => existing.id === config.id) ? current.value.map((existing) => (existing.id === config.id ? config : existing)) : [...current.value, config];
                const saved = await Kkv.setJson(kkv, KKV_MODULE, KEY_SERVERS, next);
                if (!saved.ok) return Result.err(saved.error);
                return Result.ok(undefined);
            },
            async create(config) {
                const current = await readConfigs(kkv);
                if (!current.ok) return Result.err(current.error);
                if (current.value.some((existing) => existing.id === config.id)) return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: `MCP ID 已存在: ${config.id}` }));
                const saved = await Kkv.setJson(kkv, KKV_MODULE, KEY_SERVERS, [...current.value, config]);
                if (!saved.ok) return Result.err(saved.error);
                return Result.ok(undefined);
            },
            async rename(oldId, config): Promise<Result<void, AppError>> {
                const current = await readConfigs(kkv);
                if (!current.ok) return Result.err(current.error);
                if (current.value.some((existing) => existing.id === config.id && existing.id !== oldId)) return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: `MCP ID 已存在: ${config.id}` }));
                // 换 id 只改配置行：新配置原位落库（oldId 条目替换；缺失时按追加防御）；密钥迁移由管理器编排。
                const exists = current.value.some((existing) => existing.id === oldId);
                const next = exists ? current.value.map((existing) => (existing.id === oldId ? config : existing)) : [...current.value, config];
                const saved = await Kkv.setJson(kkv, KKV_MODULE, KEY_SERVERS, next);
                if (!saved.ok) return Result.err(saved.error);
                return Result.ok(undefined);
            },
            async remove(serverId) {
                const current = await readConfigs(kkv);
                if (!current.ok) return Result.err(current.error);
                const remaining = current.value.filter((config) => config.id !== serverId);
                if (remaining.length !== current.value.length) {
                    const saved = await Kkv.setJson(kkv, KKV_MODULE, KEY_SERVERS, remaining);
                    if (!saved.ok) return Result.err(saved.error);
                }
                // 工具禁用表同清：server 删了，它的清单不该残留（幂等）。
                const disabled = await readDisabledTools(kkv);
                if (disabled.ok && disabled.value[serverId] != null) {
                    const nextTable = {...disabled.value};
                    delete nextTable[serverId];
                    const saved = await Kkv.setJson(kkv, KKV_MODULE, KEY_DISABLED_TOOLS, nextTable);
                    if (!saved.ok) return Result.err(saved.error);
                }
                return Result.ok(undefined);
            },
            // nm-style: keep-public — McpConfigStore port 契约方法（双端读禁用表的唯一入口），接口消费不是内联候选
            async listDisabledTools(): Promise<Result<McpDisabledTools, AppError>> {
                return readDisabledTools(kkv);
            },
            // nm-style: keep-public — McpConfigStore port 契约方法（双端每工具开关的唯一写通道），单调用点是接口消费不是内联候选
            async setToolDisabled(serverId, toolName, disabled) {
                const current = await readDisabledTools(kkv);
                if (!current.ok) return Result.err(current.error);
                const names = current.value[serverId] ?? [];
                const next = disabled ? [...new Set([...names, toolName])] : names.filter((name) => name !== toolName);
                const nextTable = {...current.value};
                if (next.length === 0) delete nextTable[serverId];
                else nextTable[serverId] = next;
                const saved = await Kkv.setJson(kkv, KKV_MODULE, KEY_DISABLED_TOOLS, nextTable);
                if (!saved.ok) return Result.err(saved.error);
                return Result.ok(undefined);
            },
        };
    },
} as const;

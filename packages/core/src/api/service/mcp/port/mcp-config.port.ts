/**
 * MCP 配置操作端口（`@novel-master/core/service/mcp`）：配置归一、ID 校验、
 * SKSP ref 构造、CRUD 七成员（写成功刷同步读镜像）、saveServer 三分支编排、
 * 密钥 / 授权面与镜像读口的应用消费面（service-rules §二 R13）。
 * 归一 / 校验 / ref 构造逐字转调 model / 零件本体，编排逐字转调管理器——
 * 超时常量同源（MCP_MIN/DEFAULT_TIMEOUT_MS），密文格式
 * （`mcp/{serverId}/{bearer|headers|oauth}`）不变。
 *
 * @module service/mcp/port/mcp-config
 */

import type { Result } from "@/api/common/errors/either.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { McpServerConfig, McpServerConfigInput } from "@/api/model/mcp/mcp-server-config.js";
import type { McpSaveServerInput, McpUpsertOutcome } from "@/api/model/mcp/mcp-server-upsert.js";
import type { McpDisabledTools, McpRenameOutcome } from "@/internal/domain/repo/mcp/port/mcp-config-store.port.js";

/** SKSP ref 段（`mcp/{serverId}/<kind>`）。 */
export type McpSecretRefKind = "bearer" | "headers" | "oauth";

/** OAuth 授权态单条（`oauthStates` 的行：按 server 粒度读 SKSP 单键 JSON 解析）。 */
export type McpOAuthState = {
    readonly serverId: string;
    readonly authorized: boolean;
};

/** MCP 配置操作服务（编排住管理器 / 存储，服务逐方法转调）。 */
export type McpConfigService = {
    /** 表单值 → 归一 {@link McpServerConfig}（transport 联合 / auth 联合 / timeout 钳制）。 */
    normalizeServerConfig(input: McpServerConfigInput): McpServerConfig;
    /** ID 规则（`mcp__<ID>__<tool>` 的服务器段；表单判定先剥边缘空白由调用方完成）。 */
    isValidId(id: string): boolean;
    /** SKSP ref 构造（密文格式不变）。 */
    buildSecretRef(kind: McpSecretRefKind, serverId: string): string;

    /** 读取全部归一配置（含 disabled；读路径容错，损坏值回空列表缺省）。 */
    list(): Promise<Result<readonly McpServerConfig[], AppError>>;
    /** 保存（按 id upsert）：写成功刷镜像 + 作废该 server 连接缓存。 */
    save(config: McpServerConfig): Promise<Result<void, AppError>>;
    /** 新建：id 已存在时拒绝（Result.err），不覆盖既有配置；写成功刷镜像。 */
    create(config: McpServerConfig): Promise<Result<void, AppError>>;
    /** 换 ID 保存：新 id 与其它 server 撞名时拒绝；写成功刷镜像。 */
    rename(oldId: string, config: McpServerConfig): Promise<Result<McpRenameOutcome, AppError>>;
    /** 删除 server（连带清 SKSP refs 与工具禁用清单）；写成功刷镜像 + 作废连接。 */
    remove(serverId: string): Promise<Result<void, AppError>>;
    /** 读每工具启停表：`{ [serverId]: 被关掉的工具名[] }`（读路径容错，损坏值回空表）。 */
    listDisabledTools(): Promise<Result<McpDisabledTools, AppError>>;
    /** 关闭 / 恢复某 server 的某个工具（清空时移除该 server 的条目）；写成功刷镜像。 */
    setToolDisabled(serverId: string, toolName: string, disabled: boolean): Promise<Result<void, AppError>>;

    /** saveServer 全编排（校验 + 三分支 + bearer 时机 + 连接作废，R13②，住管理器）。 */
    upsertServer(input: McpSaveServerInput): Promise<Result<McpUpsertOutcome, AppError>>;
    /** 换 ID 编排：rename → afterRename，收尾失败按旧配置改回旧 ID（存储在服务内部，签名不再穿参）。 */
    renameServer(oldId: string, config: McpServerConfig, afterRename?: () => Promise<void>): Promise<Result<McpRenameOutcome, AppError>>;

    /** 写 bearer 明文（SKSP；无 Result 通道，infra 失败 throw 冒边界）。 */
    setBearerKey(serverId: string, key: string): Promise<void>;
    /** 删 bearer 明文（SKSP）。 */
    clearBearerKey(serverId: string): Promise<void>;
    /** 全部 oauth 鉴权 server 的授权态（SKSP 单键 JSON 的 `tokens` 键判定）。 */
    oauthStates(): Promise<Result<readonly McpOAuthState[], AppError>>;
    /** 单 server 授权态判定（缺失 / 损坏 JSON 按未授权）。 */
    authorized(serverId: string): Promise<boolean>;

    /** 装配期首读两份镜像（首读失败空镜像继续 + log.warn，不阻断启动）。 */
    prime(): Promise<void>;
    /** 手动重读两份镜像（红线 R2：reload 手动重读）。 */
    reload(): Promise<Result<readonly McpServerConfig[], AppError>>;
    /** 同步读 servers 镜像（连接管理器 / OAuth / 列表页共用一份，装配与运行同读）。 */
    listServersSync(): readonly McpServerConfig[];
    /** 同步读某 server 的禁用工具清单（镜像）。 */
    disabledToolsSync(serverId: string): readonly string[];
};

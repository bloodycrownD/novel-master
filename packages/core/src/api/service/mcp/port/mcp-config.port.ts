/**
 * MCP 配置操作端口（`@novel-master/core/service/mcp`）：配置归一、ID 校验、
 * secret 表里的名字 构造、CRUD 七成员（写成功刷同步读镜像）、saveServer 三分支编排、
 * 密钥 / 授权面与镜像读口的应用消费面（service-rules §二 R13）。
 * 归一 / 校验 / ref 构造逐字转调 model / 零件本体，编排逐字转调管理器——
 * 超时常量同源（MCP_MIN/DEFAULT_TIMEOUT_MS），密文格式
 * （`mcp/{serverId}/{bearer|headers|oauth}`）不变。
 *
 * @module service/mcp/port/mcp-config
 */

import type { Result } from "@/api/common/errors/result.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { McpServerConfig, McpServerConfigInput } from "@/api/model/mcp/mcp-server-config.js";
import type { McpSaveServerInput, McpUpsertOutcome } from "@/api/model/mcp/mcp-server-upsert.js";
import type { McpDisabledTools, McpRenameOutcome } from "@/internal/domain/manager/mcp/mcp-runtime.manager.js";
import type { McpServerStatus, McpToolSnapshot } from "@/api/model/mcp/mcp-tool-snapshot.js";
// secret 表里的名字 种类与 OAuth 授权态两类型落 api/model/mcp/mcp-config.ts（配置服务实现随
// mcp 行归位管理器后，管理器按「类型落 model」取用）；端口自用 + 再导出，应用消费面不变。
import type { McpOAuthState, McpSecretRefKind } from "@/api/model/mcp/mcp-config.js";
export type { McpSecretRefKind, McpOAuthState } from "@/api/model/mcp/mcp-config.js";

/** MCP 配置操作服务（编排住管理器 / 存储，服务逐方法转调）。 */
export type McpConfigService = {
    /** 表单值 → 归一 {@link McpServerConfig}（transport 联合 / auth 联合 / timeout 钳制）。 */
    normalizeServerConfig(input: McpServerConfigInput): McpServerConfig;
    /** ID 规则（`mcp__<ID>__<tool>` 的服务器段；表单判定先剥边缘空白由调用方完成）。 */
    isValidId(id: string): boolean;
    /** secret 表里的名字 构造（密文格式不变）。 */
    buildSecretRef(kind: McpSecretRefKind, serverId: string): string;

    /** 读取全部归一配置（含 disabled；读路径容错，损坏值回空列表缺省）。 */
    list(): Promise<Result<readonly McpServerConfig[], AppError>>;
    /** 保存（按 id upsert）：写成功刷镜像 + 作废该 server 连接缓存。 */
    save(config: McpServerConfig): Promise<Result<void, AppError>>;
    /** 新建：id 已存在时拒绝（Result.err），不覆盖既有配置；写成功刷镜像。 */
    create(config: McpServerConfig): Promise<Result<void, AppError>>;
    /** 换 ID 保存：新 id 与其它 server 撞名时拒绝；写成功刷镜像。 */
    rename(oldId: string, config: McpServerConfig): Promise<Result<McpRenameOutcome, AppError>>;
    /** 删除 server（连带清 secret 表里的名字s 与工具禁用清单）；写成功刷镜像 + 作废连接。 */
    remove(serverId: string): Promise<Result<void, AppError>>;
    /** 读每工具启停表：`{ [serverId]: 被关掉的工具名[] }`（读路径容错，损坏值回空表）。 */
    listDisabledTools(): Promise<Result<McpDisabledTools, AppError>>;
    /** 关闭 / 恢复某 server 的某个工具（清空时移除该 server 的条目）；写成功刷镜像。 */
    setToolDisabled(serverId: string, toolName: string, disabled: boolean): Promise<Result<void, AppError>>;

    /** saveServer 全编排（校验 + 三分支 + bearer 时机 + 连接作废，R13②，住管理器）。 */
    upsertServer(input: McpSaveServerInput): Promise<Result<McpUpsertOutcome, AppError>>;
    /** 换 ID 编排：rename → afterRename，收尾失败按旧配置改回旧 ID（存储在服务内部，签名不再穿参）。 */
    renameServer(oldId: string, config: McpServerConfig, afterRename?: () => Promise<void>): Promise<Result<McpRenameOutcome, AppError>>;

    /** 写 bearer 明文（secret 表；无 Result 通道，infra 失败 throw 冒边界）。 */
    setBearerKey(serverId: string, key: string): Promise<void>;
    /** 删 bearer 明文（secret 表）。 */
    clearBearerKey(serverId: string): Promise<void>;
    /** 单 server 是否已存 bearer 明文（secret 表 bearer ref 有值即真；详情页密钥区展示用）。 */
    hasBearerKey(serverId: string): Promise<boolean>;
    /** 全部 oauth 鉴权 server 的授权态（secret 表里的单键 JSON 的 `tokens` 键判定）。 */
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

    /** 连接面五成员（逐字转调服务内部持有的连接管理器，签名与
     * `McpConnectionManager` 同名成员一致；有状态连接对象不交应用，
     * 两端一律经本服务触达——升级裁决 2026-12-11，R13⑤ seam 映射字面过期记偏离）。 */
    /** 显式连接一台服务器并等结果（作废旧缓存；停用的服务器不联网直接回当前状态）。 */
    connect(serverId: string): Promise<McpServerStatus>;
    /** 进页面触发：对从未尝试 / 已断开的服务器后台发起一轮连接，本轮结束后返回（永不 reject）。 */
    connectUnconnected(): Promise<void>;
    /** 全部服务器当前连接状态快照。 */
    serverStatuses(): readonly McpServerStatus[];
    /** 详情页工具卡行清单：原样读该 server 缓存全部工具（不过滤开关、不看状态）。 */
    serverTools(serverId: string): readonly McpToolSnapshot[];
    /** 退出清场：关闭全部活动连接。 */
    closeAll(): Promise<void>;
};

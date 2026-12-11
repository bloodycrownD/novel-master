/**
 * MCP 设置域服务端口：core MCP 组合工厂接缝（`McpRuntimeSeams`）与配置服务经
 * 手机端服务薄壳重组（成员名保留、连接管理器收窄界面三口），OAuth（发起 / 授权
 * 状态 / deep link 监听）的依赖绑定住在实现里不进页面。实现住 `impl/mcp.service.ts`
 * （`McpServiceImpl` 类）。
 *
 * @module lib/service/mcp/port/mcp.port
 */
import type {McpServerConfig, McpServerStatus, McpToolSnapshot} from '@novel-master/core/model/mcp';
import type {AppError, Result} from '@novel-master/core/common';
import type {McpRuntimeSeams} from '@novel-master/core/model/mcp';
import type {McpConfigService, McpSecretRefKind, McpServerConfigInput} from '@novel-master/core/service/mcp';
import type {McpRuntimeSlice} from './mcp-runtime.port';

/** 连接管理器的手机端窄口：界面三口（工具缓存 / 状态面 / 自动补连）；invalidate / connect 等内部口不外漏。 */
export interface McpConnectionHandle {
    /** 详情页工具卡读取面：不过滤开关、不看连接状态的原样缓存；从没连过或已作废返回空数组。 */
    serverTools(serverId: string): readonly McpToolSnapshot[];
    /** server 级状态唯一读取面。 */
    serverStatuses(): readonly McpServerStatus[];
    /** 对 pending / disconnected 的服务器自动补一轮连接（发起后不等结果）。 */
    connectUnconnected(): Promise<void>;
}

/** MCP 切片的手机端窄口：切片自有成员保留（连接面经服务薄壳转调核心
 * McpConfigService 同名成员），connectionManager 窄口是界面三口（数据源经
 * mcpConfigRepo）；oauth 不经此成员外漏（走服务的 oauth 成员）。 */
export type McpRuntimeHandle = Omit<McpRuntimeSlice, 'oauth'> & {readonly connectionManager: McpConnectionHandle};

/** deps 成员名 = 登记表条目名（spec §2.2）：mcpConfigRepo 仓储行（core McpConfigService 直通）+ mcpConfig 运行时条目（组合工厂接缝，配连接管理器与 OAuth 平台口）。 */
export interface McpServiceDeps {
    readonly mcpConfigRepo: McpConfigService;
    readonly mcpConfig: McpRuntimeSeams;
}

export interface McpService {
    readonly mcp: McpRuntimeHandle;
    /** 配置操作窄口：归一 / ID 校验 / SKSP ref 构造（经 mcpConfigRepo 逐字转调，密文格式 `mcp/{id}/{kind}` 不变）。 */
    readonly config: {
        /** ID 规则（`mcp__<ID>__<tool>` 的服务器段）。 */
        isValidId(id: string): boolean;
        /** 表单值 → 归一配置（transport / auth / timeoutMs 钳制）。 */
        normalizeServerConfig(input: McpServerConfigInput): McpServerConfig;
        /** SKSP ref 构造（bearer / headers / oauth）。 */
        buildSecretRef(kind: McpSecretRefKind, serverId: string): string;
    };
    readonly oauth: {
        /** 发起授权：core start → 系统浏览器；openURL 失败（无浏览器 / scheme 被拦）回收 pending 登记并以 Result.err 上行，UI 边界收口 toast。 */
        start(serverId: string): Promise<Result<void, AppError>>;
        /** 挂全局 deep link 监听（runtime 就绪后调用一次；返回解绑函数）。冷启动 getInitialURL 兜进程被回收后的回跳；运行中回调走 addEventListener。 */
        listen(): () => void;
        /** OAuth 授权状态：SKSP `mcp/{id}/oauth` 单键 JSON 里存在 `tokens` 键即视为已授权（core McpOAuthProvider 的持久化契约字段，跨实例读回行为 T-M22 锁定）。 */
        authorized(serverId: string): Promise<boolean>;
    };
    /** bearer 密钥是否已设置（SKSP `mcp/{id}/bearer` 存在性，详情页加载态读取）。 */
    hasBearerKey(serverId: string): Promise<boolean>;
    /** 写 bearer 明文（SKSP；infra 失败 throw 冒边界，设置页 try/catch 收口）。 */
    setBearerKey(serverId: string, key: string): Promise<void>;
    /** 删 bearer 明文（SKSP，详情页「清除密钥」写通道）。 */
    clearBearerKey(serverId: string): Promise<void>;
}

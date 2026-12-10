/**
 * MCP 接入的 mobile 装配切片契约（spec mcp-support Step 13/14，service-rules §二 R13）。
 *
 * 纯类型文件（零运行时导出）：切片实现已随 R13 退役（镜像下沉 core
 * McpConfigService），切片由组合工厂接缝（`createMcpRuntime` 的 `McpRuntimeSeams`）
 * 按方案 R13 mobile 映射重组——装配并入市 create-mobile-runtime.ts、服务薄壳重组住
 * 同域 impl/mcp.service.ts，两边按这里的类型消费，谁也不必为类型反向引装配层。
 *
 * @module lib/service/mcp/port/mcp-runtime.port
 */
import type {Result, AppError} from '@novel-master/core/common';
import type {McpConnectionManager, McpOAuth} from '@novel-master/core/service/mcp';
import type {McpServerConfig, McpServerStatus} from '@novel-master/core/model/mcp';

/** 配置镜像（同步读）+ per-server 工具启停 + 连接管理器与 OAuth 的 runtime 切片。 */
export interface McpRuntimeSlice {
    /** 经 core 配置服务手动重读两份镜像（servers + disabledTools）；装配期首读走 prime，UI 一般无需再调。 */
    readonly reload: () => Promise<Result<readonly McpServerConfig[], AppError>>;
    /** 同步读全部归一配置（列表页 / 详情页 / OAuth 服务现读的镜像）。 */
    readonly servers: () => readonly McpServerConfig[];
    /** 保存（按 id upsert）：core 服务落库 + 刷镜像 + invalidate 该 server 的连接缓存；业务失败转 throw 由 UI 收口。 */
    readonly save: (config: McpServerConfig) => Promise<void>;
    /** 新建：core 服务撞名拒绝（转 throw 由 UI 收口），全程不写任何密钥。 */
    readonly create: (config: McpServerConfig) => Promise<void>;
    /** 换 ID 保存（core renameServer 回滚链编排）：afterRename 在 rename 成功后、回滚链之内执行（写用户新填的 bearer）。 */
    readonly rename: (serverId: string, config: McpServerConfig, afterRename?: () => Promise<void>) => Promise<void>;
    /** 行开关：按 id 改 enabled 落库（列表页乐观更新的写通道）。 */
    readonly setEnabled: (serverId: string, enabled: boolean) => Promise<void>;
    /** 显式连接某台服务器（开关打开 / 保存 / 测试连接 / 授权成功）：作废缓存与在途尝试后连接并等结果。进页面触发的连接不经本切片，界面直接调连接管理器的 connectUnconnected。 */
    readonly connect: (serverId: string) => Promise<McpServerStatus>;
    /** 删除 server（core 口径连带清 SKSP bearer/headers/oauth refs 与工具禁用清单）+ 镜像与连接缓存同步失效。 */
    readonly remove: (serverId: string) => Promise<void>;
    /** 读某 server 的禁用工具名清单（镜像同步读）。 */
    readonly disabledTools: (serverId: string) => readonly string[];
    /** 启停某 server 的某工具：core 服务落库 + 镜像同步刷新（过滤在连接管理器出口即时生效，无需 invalidate）。 */
    readonly setToolDisabled: (serverId: string, toolName: string, disabled: boolean) => Promise<void>;
    /** 连接管理器（core 实例：缓存出口已按工具禁用清单过滤；状态标签与「测试连接」读 serverStatuses）。 */
    readonly connectionManager: McpConnectionManager;
    /** OAuth 双端回调接缝（deep link service 只调 start / handleCallback）。 */
    readonly oauth: McpOAuth;
}

/**
 * MCP 接入的 mobile 装配切片契约（spec mcp-support Step 13/14）。
 *
 * 纯类型文件（零运行时导出）：切片与工厂依赖的实现住在同域 impl/mcp-runtime.service.ts，
 * lib/manager/runtime.port.ts 与 lib/service/mcp 的域服务按这里的类型消费，谁也不必为类型
 * 反向引装配层。
 *
 * @module lib/service/mcp/port/mcp-runtime.port
 */
import type {Result, AppError} from '@novel-master/core/common';
import type {KkvService} from '@novel-master/core/service/kkv';
import type {McpConnectionManager, McpOAuth, McpRequestFn} from '@novel-master/core/service/mcp';
import type {McpServerConfig, McpServerStatus} from '@novel-master/core/model/mcp';
import type {SecretStore} from '@novel-master/core/driver/sksp';

/** 配置镜像（同步读）+ per-server 工具启停 + 连接管理器与 OAuth 的 runtime 切片。 */
export interface McpRuntimeSlice {
    /** 经 core store 一次刷新两份镜像（servers + disabledTools）；装配期调用一次，UI 一般无需再调。 */
    readonly reload: () => Promise<Result<readonly McpServerConfig[], AppError>>;
    /** 同步读全部归一配置（列表页 / 详情页 / OAuth 服务现读的镜像）。 */
    readonly servers: () => readonly McpServerConfig[];
    /** 保存（按 id upsert）：core store 落库 + 刷新镜像 + invalidate 该 server 的连接缓存。 */
    readonly save: (config: McpServerConfig) => Promise<void>;
    /** 新建：core store 撞名拒绝（转 throw 由 UI 收口），全程不写任何密钥。 */
    readonly create: (config: McpServerConfig) => Promise<void>;
    /** 换 ID 保存（core McpServerRename.withAfterStep 编排）：afterRename 在 rename 成功后、回滚链之内执行（写用户新填的 bearer）。 */
    readonly rename: (serverId: string, config: McpServerConfig, afterRename?: () => Promise<void>) => Promise<void>;
    /** 行开关：按 id 改 enabled 落库（列表页乐观更新的写通道）。 */
    readonly setEnabled: (serverId: string, enabled: boolean) => Promise<void>;
    /** 显式连接某台服务器（开关打开 / 保存 / 测试连接 / 授权成功）：作废缓存与在途尝试后连接并等结果。进页面触发的连接不经本切片，界面直接调连接管理器的 connectUnconnected。 */
    readonly connect: (serverId: string) => Promise<McpServerStatus>;
    /** 删除 server（core 口径连带清 SKSP bearer/headers/oauth refs 与工具禁用清单）+ 镜像与连接缓存同步失效。 */
    readonly remove: (serverId: string) => Promise<void>;
    /** 读某 server 的禁用工具名清单（镜像同步读）。 */
    readonly disabledTools: (serverId: string) => readonly string[];
    /** 启停某 server 的某工具：core store 落库 + 镜像同步刷新（过滤在连接管理器出口即时生效，无需 invalidate）。 */
    readonly setToolDisabled: (serverId: string, toolName: string, disabled: boolean) => Promise<void>;
    /** 连接管理器（core 实例：缓存出口已按工具禁用清单过滤；状态标签与「测试连接」读 serverStatuses）。 */
    readonly connectionManager: McpConnectionManager;
    /** OAuth 双端回调接缝（deep link service 只调 start / handleCallback）。 */
    readonly oauth: McpOAuth;
}

export interface McpRuntimeFactoryDeps {
    readonly kkv: KkvService;
    readonly secretStore: SecretStore;
    /**
   * 单请求预算（毫秒）→ 请求函数的适配构造（原生 request / 回落 fetch 的方法面
   * 由 runtime 收口）；工厂按各 server 配置的 timeoutMs 选建（同预算 memo 复用），
   * 超时归一（core 钳 >= 1000）保证缓存键有限。
   */
    readonly requestFnFor: (timeoutMs: number) => McpRequestFn;
}

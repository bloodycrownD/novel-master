/**
 * MCP 运行时（登记表 `mcp` 行的类，对象装配拍板）：对外的接缝形状
 * {@link McpRuntimeSeams} 不变，晚绑定（invalidate / connection 回填）与
 * 请求函数缓存收进本类。
 *
 * 来自 core-rows.ts 的 mcp 行体（原 api/factory/mcp/create-mcp-runtime.ts，
 * 工厂随「不许工厂函数造对象」退役）：行体只剩 new，装配逐字搬入本类——
 * configStore 按 kkv / secretStore 行现造；configService 先装配（其
 * invalidate 与 connection 两个晚绑定回调引用本类的 connectionManager 取值
 * 口，调用时才求值，与原行体的 let 回填同语义）；请求函数按各 server 配置
 * 的 timeoutMs 选建并 memo 复用（超时归一后缓存键有限）；connectionManager
 * 在服务之后装配（依赖服务的镜像读口，作废回调与连接通道都经晚绑定回填，
 * 配置保存链里先有服务）；oauth 最后装配。三个接缝成员是公开只读字段、
 * 构造器里一次性顺序装配（与原行体一次性装配后返回对象的成员语义一致；
 * 取值属性只许取件守卫：非取件的 get 访问器不留，装配逻辑收进构造器）。
 * 行体纪律不变：纯装配、零外部副作用、不抛、
 * 不订阅、不定时；MCP 的预热（await configService.prime()）仍由两端组装根
 * 取行后调。
 *
 * @module domain/manager/mcp/mcp-runtime
 */

import { CoreInternal } from "@/api/registry/core-internal.js";
import { MCP_DEFAULT_TIMEOUT_MS } from "@/api/model/mcp/mcp-server-config.js";
import { McpConfigStoreFactory } from "@/internal/domain/repo/mcp/impl/mcp-config-store.repository.js";
import { McpOAuthFactory } from "@/internal/domain/repo/mcp/mcp-oauth-provider.js";
import type { McpConnectionManager, McpOAuth } from "@/internal/domain/repo/mcp/port/mcp-connection.port.js";
import { McpSecretRefs } from "@/internal/domain/repo/mcp/port/mcp-config-store.port.js";
import type { McpConfigStore, McpDisabledTools, McpRenameOutcome } from "@/internal/domain/repo/mcp/port/mcp-config-store.port.js";
import type { McpHttpRequest, McpHttpResponse, McpRequestFn } from "@/internal/infra/mcp/ports/mcp-transport.port.js";
import type { McpRuntimeSeams } from "@/api/model/mcp/mcp-runtime.js";
import { McpConnectionManagerFactory } from "./create-mcp-connection-manager.manager.js";

// —— mcp 域存储契约类型与本值经 mcp 行宿主转出（服务层不碰存储守卫：api/service 不直取
// repo 面；契约单一语义源不变，repo port 仍是声明处）——
export { McpSecretRefs };
export type { McpConnectionManager, McpOAuth, McpConfigStore, McpDisabledTools, McpRenameOutcome };

export class McpRuntime implements McpRuntimeSeams {
    private get secretStore() { return CoreInternal.get("secretStore"); }

    /** 配置服务构造工厂（内部行 mcpConfigServiceFactory）：DefaultMcpConfigService 是 service 层类，manager 域不直接 import——方向守卫 R4，构造经本行取。 */
    private get mcpConfigServiceFactory() { return CoreInternal.get("mcpConfigServiceFactory"); }

    // nm-style: keep-local — 按各 server 的 timeoutMs 选建请求函数并 memo 复用（超时归一后缓存键有限）；mobile 切片管线原样并入。
    private readonly requestFnCache = new Map<number, McpRequestFn>();

    // 三个接缝成员收成公开只读字段（取值属性只许取件守卫：非取件的 get 不留——
    // 装配逻辑搬进构造器，与原行体一次性顺序装配同构；跨成员引用全是调用时才
    // 求值的晚绑定闭包，字段赋值顺序即原装配顺序）。
    /** 配置操作服务（CRUD 七成员 + saveServer 编排 + 密钥/授权面 + 镜像读口）；类型标接缝端口（实现恒为内部行工厂现造的 DefaultMcpConfigService）。 */
    readonly configService: McpRuntimeSeams["configService"];
    /** 连接管理器（读 servers 镜像与禁用表镜像的同一份）。 */
    readonly connectionManager: McpConnectionManager;
    /** OAuth 双端回调接缝。 */
    readonly oauth: McpOAuth;

    constructor() {
        const secretStore = this.secretStore;
        const configStore = McpConfigStoreFactory.create({ kkv: CoreInternal.get("kkv"), secretStore });
        // configService 先装配：其 invalidate / connection 两个晚绑定回调引用本类
        // connectionManager 字段，调用时才求值，与原行体的 let 回填同语义。
        this.configService = this.mcpConfigServiceFactory({
            configStore,
            secretStore,
            invalidate: (serverId) => this.connectionManager.invalidate(serverId),
            // nm-style: keep-public — 惰性连接通道：连接管理器在服务之后装配（依赖服务的镜像读口），真实消费是服务内连接面五成员的 this.deps.connection()，按名计数看不到类内引用。
            connection: () => this.connectionManager,
        });
        // nm-style: keep-local — 按各 server 的 timeoutMs 选建请求函数并 memo 复用（超时归一后缓存键有限）；mobile 切片管线原样并入。
        const requestFn: McpRequestFn = (req: McpHttpRequest): Promise<McpHttpResponse> => {
            const timeoutMs = this.configService.listServersSync().find((candidate) => candidate.transport.type !== "stdio" && candidate.transport.url === req.url)?.timeoutMs ?? MCP_DEFAULT_TIMEOUT_MS;
            const cached = this.requestFnCache.get(timeoutMs) ?? CoreInternal.get("requestFnFor")(timeoutMs);
            this.requestFnCache.set(timeoutMs, cached);
            return cached(req);
        };
        // connectionManager 在服务之后装配（依赖服务的镜像读口，作废回调与连接通道都经晚绑定回填，配置保存链里先有服务）。
        this.connectionManager = McpConnectionManagerFactory.create({
            listServers: () => this.configService.listServersSync(),
            requestFn,
            // SKSP get 的失败（infra 异常）由连接管理器按「无 token」兜底（服务器 401 会归 auth）。
            bearerToken: secretStore.get.bind(secretStore),
            disabledTools: this.configService.disabledToolsSync.bind(this.configService),
        });
        // oauth 最后装配。
        this.oauth = McpOAuthFactory.create({ listServers: () => this.configService.listServersSync(), secretStore });
    }
}

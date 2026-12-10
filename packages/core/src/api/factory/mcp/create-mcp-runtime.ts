/**
 * MCP 运行时组合工厂（`@novel-master/core/factory`，service-rules §4.2）：
 * 配置存储、配置服务（含同步读镜像与 prime 首读）、连接管理器与 OAuth 接缝
 * 在核心内部一次装配——`McpConfigStoreFactory` / `McpConnectionManagerFactory` /
 * `McpOAuthFactory` 三工厂随之撤出公开桶（§5.4），两端 runtime 不再各自拼装
 * MCP 域。装配后调用方 `await seams.configService.prime()` 完成镜像首读
 * （首读失败空镜像继续，红线 R2）。
 *
 * @module api/factory/mcp/create-mcp-runtime
 */

import { MCP_DEFAULT_TIMEOUT_MS } from "@/api/model/mcp/mcp-server-config.js";
import { DefaultMcpConfigService } from "@/api/service/mcp/impl/mcp-config.service.js";
import { McpConfigStoreFactory } from "@/internal/domain/repo/mcp/impl/mcp-config-store.repository.js";
import { McpConnectionManagerFactory } from "@/internal/domain/manager/mcp/create-mcp-connection-manager.manager.js";
import { McpOAuthFactory } from "@/internal/domain/repo/mcp/mcp-oauth-provider.js";
import type { KkvService } from "@/internal/domain/model/kkv/kkv.js";
import type { SecretStore } from "@/internal/domain/model/sksp/secret-store.js";
import type { McpConfigService } from "@/api/service/mcp/port/mcp-config.port.js";
import type { McpConnectionManager } from "@/internal/domain/repo/mcp/port/mcp-connection.port.js";
import type { McpHttpRequest, McpHttpResponse, McpRequestFn } from "@/internal/infra/mcp/ports/mcp-transport.port.js";
import type { McpOAuth } from "@/internal/domain/repo/mcp/port/mcp-connection.port.js";

/** 组合工厂的装配依赖（两端 runtime 注入平台端口：KKV、密钥库与请求函数适配）。 */
export interface McpRuntimeDeps {
    readonly kkv: KkvService;
    readonly secretStore: SecretStore;
    /**
   * 单请求预算（毫秒）→ 请求函数的适配构造（桌面传常函数、移动按预算选建原生
   * request）；工厂按各 server 配置的 timeoutMs 选建（同预算 memo 复用），超时
   * 归一（core 钳 >= 1000）保证缓存键有限。
   */
    readonly requestFnFor: (timeoutMs: number) => McpRequestFn;
}

/** MCP 域的运行时接缝面（接口类型；两端契约按此重组切片）。 */
export interface McpRuntimeSeams {
    /** 配置操作服务（CRUD 七成员 + saveServer 编排 + 密钥/授权面 + 镜像读口）。 */
    readonly configService: McpConfigService;
    /** 连接管理器（读 servers 镜像与禁用表镜像的同一份）。 */
    readonly connectionManager: McpConnectionManager;
    /** OAuth 双端回调接缝。 */
    readonly oauth: McpOAuth;
}

export const createMcpRuntime = (deps: McpRuntimeDeps): McpRuntimeSeams => {
    const configStore = McpConfigStoreFactory.create({ kkv: deps.kkv, secretStore: deps.secretStore });
    // 连接管理器在服务之后装配（依赖服务的镜像读口），作废回调与连接通道都经
    // 间接层回填（配置保存链里先有服务）。
    let invalidate: (serverId: string) => void = () => undefined;
    let connectionManager: McpConnectionManager;
    const configService = new DefaultMcpConfigService({
        configStore,
        secretStore: deps.secretStore,
        invalidate: (serverId) => invalidate(serverId),
        // nm-style: keep-public — 惰性连接通道：连接管理器在服务之后装配（依赖服务的镜像读口），真实消费是服务内连接面五成员的 this.deps.connection()，按名计数看不到类内引用。
        connection: () => connectionManager,
    });

    // nm-style: keep-local — 按各 server 的 timeoutMs 选建请求函数并 memo 复用（超时归一后缓存键有限）；mobile 切片管线原样并入。
    const requestFnCache = new Map<number, McpRequestFn>();
    const requestFn: McpRequestFn = (req: McpHttpRequest): Promise<McpHttpResponse> => {
        const timeoutMs = configService.listServersSync().find((candidate) => candidate.transport.type !== "stdio" && candidate.transport.url === req.url)?.timeoutMs ?? MCP_DEFAULT_TIMEOUT_MS;
        const cached = requestFnCache.get(timeoutMs) ?? deps.requestFnFor(timeoutMs);
        requestFnCache.set(timeoutMs, cached);
        return cached(req);
    };

    connectionManager = McpConnectionManagerFactory.create({
        listServers: () => configService.listServersSync(),
        requestFn,
        // SKSP get 的失败（infra 异常）由连接管理器按「无 token」兜底（服务器 401 会归 auth）。
        bearerToken: deps.secretStore.get.bind(deps.secretStore),
        disabledTools: configService.disabledToolsSync.bind(configService),
    });
    invalidate = (serverId) => connectionManager.invalidate(serverId);
    const oauth = McpOAuthFactory.create({ listServers: () => configService.listServersSync(), secretStore: deps.secretStore });

    return { configService, connectionManager, oauth };
};

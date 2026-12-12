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
 * 配置保存链里先有服务）；oauth 最后装配。三个接缝成员都在首次触碰时装配
 * 一次并缓存（行本身造过缓存，成员复取同一实例——与原行体一次性装配后
 * 返回对象的成员语义一致）。行体纪律不变：纯装配、零外部副作用、不抛、
 * 不订阅、不定时；MCP 的预热（await configService.prime()）仍由两端组装根
 * 取行后调。
 *
 * @module domain/manager/mcp/mcp-runtime
 */

import { CoreInternal } from "@/api/registry/core-internal.js";
import { MCP_DEFAULT_TIMEOUT_MS } from "@/api/model/mcp/mcp-server-config.js";
import { DefaultMcpConfigService } from "@/api/service/mcp/impl/mcp-config.service.js";
import { McpConfigStoreFactory } from "@/internal/domain/repo/mcp/impl/mcp-config-store.repository.js";
import { McpOAuthFactory } from "@/internal/domain/repo/mcp/mcp-oauth-provider.js";
import type { McpConnectionManager, McpOAuth } from "@/internal/domain/repo/mcp/port/mcp-connection.port.js";
import type { McpHttpRequest, McpHttpResponse, McpRequestFn } from "@/internal/infra/mcp/ports/mcp-transport.port.js";
import type { McpRuntimeSeams } from "@/api/model/mcp/mcp-runtime.js";
import { McpConnectionManagerFactory } from "./create-mcp-connection-manager.manager.js";

export class McpRuntime implements McpRuntimeSeams {
    private get secretStore() { return CoreInternal.get("secretStore"); }

    // nm-style: keep-local — 按各 server 的 timeoutMs 选建请求函数并 memo 复用（超时归一后缓存键有限）；mobile 切片管线原样并入。
    private readonly requestFnCache = new Map<number, McpRequestFn>();
    // 晚绑定槽（原行体的 let 回填收进类）：configService 先装配，其 invalidate / connection
    // 回调经下方取值口在调用时才求值；connectionManager 装配时又读 configService 的镜像。
    private configServiceSlot: DefaultMcpConfigService | undefined;
    private connectionManagerSlot: McpConnectionManager | undefined;
    private oauthSlot: McpOAuth | undefined;

    get configService(): DefaultMcpConfigService {
        if (this.configServiceSlot == null) {
            const configStore = McpConfigStoreFactory.create({ kkv: CoreInternal.get("kkv"), secretStore: this.secretStore });
            this.configServiceSlot = new DefaultMcpConfigService({
                configStore,
                secretStore: this.secretStore,
                invalidate: (serverId) => this.connectionManager.invalidate(serverId),
                // nm-style: keep-public — 惰性连接通道：连接管理器在服务之后装配（依赖服务的镜像读口），真实消费是服务内连接面五成员的 this.deps.connection()，按名计数看不到类内引用。
                connection: () => this.connectionManager,
            });
        }
        return this.configServiceSlot;
    }

    get connectionManager(): McpConnectionManager {
        if (this.connectionManagerSlot == null) {
            // nm-style: keep-local — 按各 server 的 timeoutMs 选建请求函数并 memo 复用（超时归一后缓存键有限）；mobile 切片管线原样并入。
            const requestFn: McpRequestFn = (req: McpHttpRequest): Promise<McpHttpResponse> => {
                const timeoutMs = this.configService.listServersSync().find((candidate) => candidate.transport.type !== "stdio" && candidate.transport.url === req.url)?.timeoutMs ?? MCP_DEFAULT_TIMEOUT_MS;
                const cached = this.requestFnCache.get(timeoutMs) ?? CoreInternal.get("requestFnFor")(timeoutMs);
                this.requestFnCache.set(timeoutMs, cached);
                return cached(req);
            };
            this.connectionManagerSlot = McpConnectionManagerFactory.create({
                listServers: () => this.configService.listServersSync(),
                requestFn,
                // SKSP get 的失败（infra 异常）由连接管理器按「无 token」兜底（服务器 401 会归 auth）。
                bearerToken: this.secretStore.get.bind(this.secretStore),
                disabledTools: this.configService.disabledToolsSync.bind(this.configService),
            });
        }
        return this.connectionManagerSlot;
    }

    get oauth(): McpOAuth {
        if (this.oauthSlot == null) this.oauthSlot = McpOAuthFactory.create({ listServers: () => this.configService.listServersSync(), secretStore: this.secretStore });
        return this.oauthSlot;
    }
}

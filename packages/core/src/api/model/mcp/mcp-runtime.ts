/**
 * MCP 运行时装配契约类型：登记表 `mcp` 行（createMcpRuntime 行体）的依赖与
 * 接缝面。定义逐字搬自 api/factory/mcp/create-mcp-runtime.ts（工厂目录退役
 * 后归此）；消费方：手机端 runtime.port.ts、lib/service/mcp/port/mcp.port.ts、
 * mcp-oauth-service.test.ts。
 *
 * @module api/model/mcp/mcp-runtime
 */

import type { KkvService } from "@/internal/domain/model/kkv/kkv.js";
import type { SecretStore } from "@/internal/domain/model/sksp/secret-store.js";
import type { McpConfigService } from "@/api/service/mcp/port/mcp-config.port.js";
import type { McpConnectionManager, McpOAuth } from "@/internal/domain/repo/mcp/port/mcp-connection.port.js";
import type { McpRequestFn } from "@/internal/infra/mcp/ports/mcp-transport.port.js";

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

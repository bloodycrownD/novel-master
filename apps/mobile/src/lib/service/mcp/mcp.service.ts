/**
 * MCP 设置域服务：core 的 MCP 切片与 SKSP 原样露出，OAuth（发起 / 授权状态 /
 * deep link 监听）由域内工厂构造，依赖绑定住在服务里不进页面。
 * @module lib/service/mcp/mcp.service
 */
import type {SecretStore} from '@novel-master/core/sksp';
import {createMcpOauthService} from './mcp-oauth.service';
import type {McpRuntimeSlice} from './mcp-runtime.port';

export interface McpServiceDeps {
    readonly mcp: McpRuntimeSlice;
    readonly secretStore: SecretStore;
}

export type McpService = ReturnType<typeof createMcpService>;

// nm-style: keep-public — spec：service 是页面的唯一出口（接口+工厂形态）；ServiceFactory 是唯一调用方，内联会把域装配搬进工厂
// nm-style: keep-bare: 工厂+类型族(skill 5.3 例外)
export function createMcpService(deps: McpServiceDeps) {
    return {
        mcp: deps.mcp,
        secretStore: deps.secretStore,
        oauth: createMcpOauthService(deps),
    };
}

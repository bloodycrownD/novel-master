/**
 * MCP 设置域服务：core 的 MCP 切片与 SKSP 原样露出，OAuth 的发起 / 授权状态 /
 * deep link 监听绑定到注入的依赖上。
 * @module lib/service/mcp/mcp.service
 */
import type {McpRuntimeSlice} from '@/runtime/mcp-slice';
import type {SecretStore} from '@novel-master/core/sksp';
import {McpOauthService} from './mcp-oauth.service';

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
        // nm-style: keep-public — 服务契约成员：页面经 Services.get().mcp 调用，依赖绑定住在服务里不进页面（目标形态），内联即破层
        oauthStart: (serverId: string) => McpOauthService.start(deps, serverId),
        // nm-style: keep-public — 服务契约成员，同 oauthStart
        oauthAuthorized: (serverId: string) => McpOauthService.authorized(deps, serverId),
        listen: () => McpOauthService.listen(deps),
    };
}

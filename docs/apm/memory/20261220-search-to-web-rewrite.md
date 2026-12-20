
## user

「DuckDuckGo：既然是内置的，说明 id 都是固定的一个，我们直接走 duckduckgo，根本不用看模版，也不用改 schema。密钥听你的，和 MCP 一样就行。OAuth 我觉得应该先拆，事实上 OAuth 本来就应该在 infra 层，而不是绑定 MCP。工具名叫 website 吧，统一。没有能跑的站点时摘掉工具：是的。」

## assistant

阶段一（OAuth 拆离 MCP）已做完并提交，阶段二（website 域）还没开始。

- 落位：网络步骤在 `internal/infra/oauth/`（端口 `OAuthClientPort` + `SdkOAuthClient`）；流程编排在 `internal/domain/manager/oauth/oauth.manager.ts`（`OauthManager`，行名 `oauthManager`），只认同文件里的 `OAuthHost` 接口（地址、当前状态、写回状态的办法）。宿主接口不能单独放 `*.port.ts`——架构守卫规定端口文件只许在 `repo/<功能>/port` 与 `service/<功能>/port` 下。
- 行名规则：管理器行名 = 类名首字母小写，`OAuthManager` 会被要求叫 `oAuthManager`，所以类名写成 `OauthManager`。
- 数据形状挪到 `api/model/oauth`（`OAuthState` / `OAuthCallback`，只有类型，运行时导出为空，快照是 `[]`）。
- MCP 侧：`McpManager.oauthHost(serverId)` 包宿主；MCP 自己的 OAuth 管理器删除；协议仓储只剩工具请求；密钥引用种类去掉 oauth。
- 新增 `OauthManager.accessToken(host)`：没授权给 null，过期用刷新令牌换新并写回；换到令牌时记 `expiresAtMs`。这个方法目前没有调用方，是给 website 用的，没有冒烟。
- 测试现状（对照过改动前的提交）：`test/package-exports`、`test/architecture`、`test/registry`、`test/mcp` 在改动前就是红的（之前 MCP 重写后测试没跟上）；这次改动后 architecture 从 18 红降到 16 红，package-exports 的失败项与改动前相同，`model/oauth` 快照通过。测试欠账仍然在。
- 还发现一个事实：MCP 取数现在根本没用 OAuth 令牌，infra 的 MCP 客户端只带 bearer 令牌；OAuth 在 MCP 里只做到「授权并把令牌存下来」。

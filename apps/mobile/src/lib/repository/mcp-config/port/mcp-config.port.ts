/**
 * mcpConfigRepository 仓储的契约（同层依赖整改：Repo 行落真仓储类，行名不变）。
 * 面 = core McpConfigService 的全镜像（配置 CRUD、镜像读口、密钥/授权面、连接
 * 面五成员；有状态连接管理器不交应用，一律经本仓储触达）。仓储逐成员一行转调。
 * 实现见 `../impl/mcp-config.repository.ts`。
 */
import type {McpConfigService} from '@novel-master/core/service/mcp';

export type McpConfigRepositoryPort = McpConfigService;

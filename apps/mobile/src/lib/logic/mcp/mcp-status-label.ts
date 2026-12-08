/**
 * MCP 服务器状态的短标签：已连接 / 连接中 / 已断开 / 未连接（从未尝试与已失败同标「未连接」；
 * 失败原因另由详情页的状态行与列表副标题直显 failure.detail）。列表页徽标与详情页分组头共用。
 */
import type {McpServerStatus} from '@novel-master/core/model/mcp';
import type {SettingsMessageKey} from '@novel-master/core/model/settings';

export const McpStatusLabel = {
    key(status: McpServerStatus): SettingsMessageKey {
        switch (status.state) {
            case 'ready':
                return 'settings.mcp.list.connected';
            case 'connecting':
                return 'settings.mcp.list.connecting';
            // 已断开复用详情页的键（list.disconnected 的键值是「未连接」，别接错）。
            case 'disconnected':
                return 'settings.mcp.detail.status_disconnected';
            default:
                return 'settings.mcp.list.disconnected';
        }
    },
} as const;

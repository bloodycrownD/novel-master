/**
 * 智能体域出口（spec service-composition §2.1）：只 re-export 域端口类型，
 * 不转出任何实现值（裁决 7）。界面 / hooks 引域内类型从这里取；服务实例
 * 一律经登记表取用：`Services.get('agents')`（@/lib/service/registry）。
 */
export type {AgentPickerRow, AgentPickerRows, AgentsService} from './port/agents.port';
export type {AgentRunOptions, AgentRunScope, AgentRunService} from './port/agent-run.port';

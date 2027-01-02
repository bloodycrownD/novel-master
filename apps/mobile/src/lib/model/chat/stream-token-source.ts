/**
 * token 计数来源：usage=基线来自事件真值（run 级累计），读值=基线+增量；
 * heuristic=基线为 0 的纯估算。运行状态持久化退役后，端上用本层的纯数据联合，
 * 不再依赖 core 的会话运行状态模型。
 *
 * @module lib/model/chat/stream-token-source
 */
export type TokenCountSource = 'usage' | 'heuristic';

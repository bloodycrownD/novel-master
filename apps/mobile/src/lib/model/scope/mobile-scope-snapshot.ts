/**
 * 手机端工作区指针快照：当前项目/会话 id（均为 undefined 表示未落点）。
 * scope 服务（`lib/service/scope`）调和持久层指针后的返回形状，React 侧
 * 经 `useMobileScope()` 消费。
 */
export interface MobileScopeSnapshot {
    projectId: string | undefined;
    sessionId: string | undefined;
}

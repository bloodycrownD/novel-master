/**
 * 会话定位（项目 + 会话）：mobile 侧导航参数与工作区快照用的 UI 类型。
 * core 已删除同名类型，此接口只留在 mobile 侧。
 */
export interface SessionScope {
    readonly projectId: string;
    readonly sessionId: string;
}

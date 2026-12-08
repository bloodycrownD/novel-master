/** core Result 的线上结构（`Result` 本体尚未进 public 面，三期收口时换真类型）。 */
type ResultWire<T> = {readonly ok: true; readonly value: T} | {readonly ok: false; readonly error: unknown};

/** 会话/模型仓储窄口（估算器只消费这一小撮读取方法）。 */
export interface StreamTokenModelHintRuntime {
    readonly sessions: {
        // ResultWire：core 的 Result 线上结构（`Result` 本体尚未进 public 面，三期收口）。
        getSessionAgentConfig(id: string): Promise<ResultWire<{agentId: string; modelId?: string | undefined}>>;
    };
    readonly agentRegistry: {
        // 五期门⑦：registry 读口已知失败走 Result（结构同 ResultWire）。
        // 变更点 31 两层化：projectId 缺省（undefined）只解析全局层。
        get(projectId: string | undefined, agentId: string): Promise<ResultWire<{model?: string | undefined}>>;
    };
    readonly providerModels: {
        // 五期门⑦：getSavedById 已知失败走 Result（结构同 ResultWire）。
        getSavedById(id: string): Promise<ResultWire<{vendorModelId: string} | null>>;
    };
}

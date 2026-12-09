/** core Result 的线上结构（`Result` 本体尚未进 public 面，三期收口时换真类型）。 */
type ResultWire<T> = {readonly ok: true; readonly value: T} | {readonly ok: false; readonly error: unknown};

/**
 * 估算器的声明式依赖（成员 = 估算器消费的三个读取口，service-composition §7.3
 * 保留触点④整改：签名收声明式依赖对象，组装根/薄委托闭包按成员拼对象传入，
 * 不再收整个 runtime）。
 */
export interface StreamTokenEstimatorDeps {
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

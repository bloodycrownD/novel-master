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
        /** 会话行：所属项目与智能体绑定（agent 定义两层解析要先查项目层）。 */
        queryById(id: string): Promise<ResultWire<{projectId: string; agentConfig: {agentId: string; modelId?: string | undefined} | null} | null>>;
    };
    readonly agentService: {
        // 单条定义的两个读口（各只查本层）：读口已知失败走 Result（结构同 ResultWire）。
        queryAgentFromProject(projectId: string, agentId: string): Promise<ResultWire<{model?: string | undefined} | null>>;
        queryAgentFromGlobal(agentId: string): Promise<ResultWire<{model?: string | undefined} | null>>;
    };
    readonly models: {
        // 五期门⑦：queryById 已知失败走 Result（结构同 ResultWire）。
        queryById(id: string): Promise<ResultWire<{vendorModelId: string} | null>>;
    };
}

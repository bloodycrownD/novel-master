/**
 * 会话 agent 元信息（R16 合并 desktop `prompt.ts agentMeta` 与 mobile
 * `chat-agent-meta.ts load` 的两端口超集形状）。
 *
 * desktop 读 `modelDisabled` 三态旗标（存在 / 已关闭 / 不存在），mobile 读
 * `modelLabel` 并自填 tokenLabel 槽位；`AGENT_RUN_RESOLVE_KEYS` 归一判定
 * （resolve 已知失败 → `source: "none"`）随成员进核心。
 *
 * @module api/model/agent/session-agent-meta
 */

/** 会话 agent 元信息：解析失败归一 none 待重选态，成功为 session 态超集。 */
export type SessionAgentMeta = {
    /** `session` = 会话独立持有的 agentId 解析成功；`none` = 指向的 agent 已删（待重选）。 */
    readonly source: "session" | "none";
    /** none 态恒 undefined；session 态为 registry 身份（文件名）。 */
    readonly agentId?: string;
    /** none 态为「未配置」占位文案；session 态为 definition.name。 */
    readonly agentName: string;
    /** 模型标签三态：未选 / 占位「模型不存在」 / 服务商前缀真名。 */
    readonly modelLabel: string;
    /** 三态旗标（desktop 消费）：模型存在但已关闭 / 不存在时为 true；缺省 = 正常。 */
    readonly modelDisabled?: boolean;
    readonly hasDedicatedModel: boolean;
    /** 生效模型来源：agent pin 压制一切，否则跟随会话。 */
    readonly modelSource: "agent-pin" | "session";
};

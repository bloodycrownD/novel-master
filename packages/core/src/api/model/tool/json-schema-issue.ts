/**
 * JSON Schema 校验问题：工具入参 / 出参校验失败时，随 `TOOL_INVALID_ARGUMENT` 的 `issues` 带回的载荷形态。
 * 校验实现在 internal/domain/component/tool 的 `JsonSchemaValidator`；本类型是 `TOOL_INVALID_ARGUMENT` 载荷契约的一部分，归声明面。
 *
 * @module api/model/tool/json-schema-issue
 */

/** 一条校验问题：`path` 是值所在的属性链（根为空串），`message` 带 `path` 前缀说哪里不对（直接可拼给模型看）。 */
export interface JsonSchemaIssue {
    readonly path: string;
    readonly message: string;
}

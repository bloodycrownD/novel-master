---
date: 2026-12-28 18:40
title: 工具 schema 统一成 JSON Schema，tool 范围内 zod 退役
keywords: zod, JSON Schema, JsonSchemaValidator, Tool, ExternalTool, inputSchema, outputSchema, tool-runner, MCP
abstract: 负责人嫌 zod 不好用，决定一点点拆；第一刀切 tool：Tool / ExternalTool 合并成单一 Tool（入参、出参都是 JSON Schema 声明），自写 Either 风格校验器 JsonSchemaValidator，10 个自带工具的 zod 声明手写成 JSON Schema，zod→JSON Schema 转换器删除。
---

user:
`Tool`（zod inputSchema）和 `ExternalTool`（现成 JSON Schema）可以合并吗？同时移除 zod，我现在觉得 zod 对我们并不是很好用。→ zod 一点点处理，不用一次性完成，先搞 tool 相关。→ 校验器自己写，Either 风格；outputSchema 不也应该是 JSON Schema 吗？

assistant:
合并后的 `Tool`：`inputSchema: ToolSchema`（必填）、`outputSchema?: ToolSchema`，都是 `Readonly<Record<string, unknown>>` 的 JSON Schema 对象；`ExternalTool` 与 `"inputSchema" in tool` 判别式删除，`RegisteredTool = Tool<any, any, Ctx>`。

校验器 `api/common/validation/json-schema.ts`（负责人要求写成函数、不用对象变量）：`validateJsonSchema(schema, value): Result<unknown, readonly JsonSchemaIssue[]>`，只认子集（type 含数组、properties / required / additionalProperties / patternProperties、items、enum / const、minimum / maximum 及 exclusive、minLength / maxLength / minItems / maxItems、pattern、anyOf / oneOf / allOf），不认识的关键字（`$ref` / `format` / `if-then-else` 等）一律放行；不填默认值、不做类型转换，通过时原值返回；问题一次收齐，`message` 带 `path` 前缀（格式化器直接拼给模型）。

运行器：入参、出参一律按声明校验（MCP 工具也一样，原来是裸放），入参不过报 `TOOL_INVALID_ARGUMENT`，出参不过报 `TOOL_FAILED`。`AppError` 的 `TOOL_INVALID_ARGUMENT.issues` 类型改成 `JsonSchemaIssue[]`（`PROVIDER_INVALID_ARGUMENT` / `SMART_SORT_RULE_INVALID_ARGUMENT` 仍是 zod 的 `ZodIssue[]`，属于后续范围）。

curl 的跨字段规则（协议白名单、请求头数量 / 命名 / 换行 / 字节上限、请求体 1MB、GET/HEAD 不带 body）从 `superRefine` 挪进 `run` 入口，不通过返回 `TOOL_INVALID_ARGUMENT`。

行为变化（负责人需知）：自带工具不再带 zod 转换添的 `$schema` / `additionalProperties:false` / `default`，多带的字段不再被静默剥掉而是放行（run 不读就无事）；curl 的 method / timeout 不再是「必填但有默认值」而是可选，默认值由 run 里 `??` 给；MCP 工具的非对象入参本地就拦下，不再送到调用通道。

连带：`serialization-zod-to-json-schema.ts` 删除（common-surface 清单同步，新增 `validation` 目录与文件钉样）；`tool-definitions.registry` 只剩 description 求值 + inputSchema 浅拷贝；`builtin-tools-from-registry.fixture.json` 重新生成（逐字段核对过，除上述 zod 添的关键字外内容一致）。

验证：9 个 workspace 类型检查通过；tool / mcp / common 目录测试全绿；agent 目录的红与 `core-rows.test.ts` 在改动前 HEAD 上同样红。

负责人追问「类型判定表放 util 更好吧、之前没这样的工具吗」：查过 `Guards` / `Coerce` / `Number` 都没有按 JSON 类型名判定的东西（最接近的只有 `Guards.isRecord`、`Coerce.strictNumber`），于是把那张表收成 `Guards.isJsonType(type, value)` 与配套的 `Guards.jsonTypeName(value)`，校验器改为调用它们。

下一步候选：`model-settings-from-json` 等仍在用 zod 的 `PROVIDER_INVALID_ARGUMENT` / `SMART_SORT_RULE_INVALID_ARGUMENT` 链路。

追加（同日）：负责人问 `ToolRegistry.register` 的重名 `assert` 有没有必要。结论是没有——Map 的 key 天然唯一，断言只拦「同名覆盖」，生产里两个调用方（`BuiltinTools.ensure` 的 `get == null` 判断、`registerMcpTools` 的先 `unregister`）都是为绕开它写的垫步。按负责人拍板去掉：`register` 只剩 `set`，同名覆盖且留在原清单位置；两处垫步删除；`tool-registry.test.ts` 的「重名抛错」用例改成「同名覆盖、顺序不变」。

追加（同日）：`getByNames`（原 `resolveTools`）不再 assert 缺失名——负责人指出 MCP 工具是动态注册的，「名单里的名字一定在册」守不住，assert 不合适；现在不在册的名字直接跳过、保持名单顺序。命名约定：批量按 key / 名字取用 `getByXxx`，仓库里的 `getMany` 一并改成 `getByKeys`（session-kkv 与 file_cache 两条链的端口、仓储、管理器、调用方与测试）。

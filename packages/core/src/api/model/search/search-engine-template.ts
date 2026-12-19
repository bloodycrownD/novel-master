/**
 * 搜索模板：一份可执行、可编辑的引擎请求描述（出厂预置与自定义实例共用）。
 *
 * 占位符语义见 template-engine：URL 内仅 `{{query}}` 百分号编码，其余原样替换；
 * defaultBody 先 JSON.parse 再结构化遍历字符串值（整值 `"{{count}}"` 替换为 number）。
 * v2 透传口径：响应侧不做任何映射配置——执行器递归提取最长对象数组，JSON 文本回流。
 */
export interface SearchEngineTemplate {
  /** 显示名（工具描述 / 设置页 / 错误文案共用）。 */
  readonly name: string;
  readonly method: "GET" | "POST";
  /** 可含 `{{query}}` / `{{count}}` / `{{apiKey}}` / `{{baseUrl}}`。 */
  readonly url: string;
  /** 头值可内插占位符（如 `Bearer {{apiKey}}`，apiKey 不编码）；头名须为非空 HTTP token。 */
  readonly headers: Readonly<Record<string, string>>;
  /** 可选：POST 默认 body（合法 JSON 对象文本，占位符只出现在字符串值内）；留空则依赖 agent 调用时传 params。 */
  readonly defaultBody?: string;
  /** 参数说明（装配期原样拼进工具描述）。 */
  readonly paramHint: string;
}

/** 自定义引擎实例：模板本体只存占位符，明文 key / baseUrl 另存 secret 表 / engineBaseUrls。 */
export interface CustomEngineDef {
  /** `custom:{nanoid8}`。 */
  readonly id: string;
  readonly name: string;
  readonly template: SearchEngineTemplate;
  /** ISO 8601。 */
  readonly createdAt: string;
}

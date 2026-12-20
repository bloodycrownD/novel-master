/**
 * 网站站点请求模板与 curl 导入草稿契约。
 *
 * 请求描述一次可执行的 HTTP 请求：URL / 请求头可内插 `{{apiKey}}` 或
 * `{{accessToken}}`，POST 的 `defaultBody` 是合法 JSON 对象文本；运行时把
 * 工具入参 params 原样透传（GET 拼查询串、POST 浅合并），不按参数名替换占位符。
 *
 * @module api/model/website/website-request
 */

/** 网站站点的请求模板（url / headers / defaultBody 可含鉴权占位符）。 */
export interface WebsiteRequest {
    readonly method: "GET" | "POST";
    readonly url: string;
    readonly headers: Readonly<Record<string, string>>;
    /** 可选：POST 默认请求体（合法 JSON 对象文本，占位符只出现在字符串值内）。 */
    readonly defaultBody?: string;
    /** 参数说明（装配期原样拼进工具描述，给模型看）。 */
    readonly paramHint: string;
}

/** curl 解析成功后的表单草稿（method / url / headers / defaultBody 预填）。 */
export interface CurlCommandDraft {
    readonly method: "GET" | "POST";
    /** 请求 URL（含 `-G` 时已并入 data 查询串）。 */
    readonly url: string;
    /** 请求头；疑似密钥值已替换为 `{{apiKey}}`。 */
    readonly headers: Readonly<Record<string, string>>;
    /** 请求体原文（`-d` / `--data-raw`；疑似密钥值已替换为 `{{apiKey}}`）。 */
    readonly defaultBody?: string;
    /** 识别出的明文密钥值（保存时落密钥表；模板里只有 `{{apiKey}}` 占位符）。 */
    readonly apiKey?: string;
}

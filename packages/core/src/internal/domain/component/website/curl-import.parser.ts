/**
 * curl 命令导入解析 + 明文密钥启发式检测。
 *
 * - `parseCommand` 是纯解析：支持 `-X` / `-H` / `-d` / `--data-raw` / `-G`
 *   基本形态，识别出的疑似密钥值替换为 `{{apiKey}}` 占位符并随草稿单独携带，
 *   密钥真正落密钥表发生在保存时。
 * - `findPlaintextSecrets` 是密钥检测的**全仓唯一实现**：解析侧的密钥识别与
 *   保存路径的模板校验（website-site.validator）调用同一函数。
 *
 * @module domain/component/website/curl-import.parser
 */

import { Arrays } from "@/api/common/util/arrays.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import type { CurlCommandDraft } from "@/api/model/website/website-request.js";

/** `sk-` 前缀 token（OpenAI 系密钥形态；短至 3 字符也按密钥识别）。 */
const SK_TOKEN_PATTERN = /\bsk-[A-Za-z0-9_-]{3,}/g;

/** `Bearer` 后的长 token（≥20 字符；`{{apiKey}}` 含花括号天然不命中）。 */
const BEARER_TOKEN_PATTERN = /\bBearer\s+([A-Za-z0-9._~+/=-]{20,})/gi;

/** 鉴权头 / 参数赋值形态：`Authorization`、`X-API-KEY`、`X-Subscription-Token`、`api_key` 等。 */
const ASSIGNMENT_SECRET_PATTERN = /(?:Authorization|X-API-Key|X-Subscription-Token|api[-_]?key|subscription-token)["']?\s*[:=]\s*["']?(?:Bearer\s+)?([A-Za-z0-9._~+/=-]{20,})/gi;

/** curl 解析失败的统一错误（key `error.tool.website_curl_parse_failed`，params 带英文 reason）。 */
const parseFail = (reason: string): Result<CurlCommandDraft, AppError> =>
    Result.err(new AppError("TOOL_WEBSITE_INVALID_ARGUMENT", { descriptor: { key: "error.tool.website_curl_parse_failed", params: { reason } } }));

export const CurlImportParser = {
    /**
     * 明文密钥启发式检测：返回文本中命中的密钥原文（去重、按出现序）。
     *
     * 只做形态识别，不判断有效性；调用方决定拒绝保存还是替换为占位符。
     */
    findPlaintextSecrets(text: string): readonly string[] {
        const secrets: string[] = [];
        for (const match of text.matchAll(SK_TOKEN_PATTERN)) Arrays.pushIfAbsent(secrets, match[0]);
        for (const match of text.matchAll(BEARER_TOKEN_PATTERN)) Arrays.pushIfAbsent(secrets, match[1]);
        for (const match of text.matchAll(ASSIGNMENT_SECRET_PATTERN)) Arrays.pushIfAbsent(secrets, match[1]);
        return secrets;
    },

    /** 取 `-X` / `--request` 等带值选项的下一个 token（缺值返回 undefined）。 */
    readOptionValue(tokens: readonly string[], index: number): string | undefined {
        return tokens[index + 1];
    },

    /**
     * 解析一条 curl 命令为表单草稿（纯解析，不写表）。
     *
     * 支持选项：`-X` / `--request`、`-H` / `--header`、`-d` / `--data` /
     * `--data-raw` / `--data-binary`、`-G` / `--get`、`--url`；其余选项整体拒绝
     * （不做半填）。`-G` 时 data 并入 URL 查询串、method 归 GET；`-d` 与无 `-X`
     * 时 method 缺省 POST。疑似密钥只能由请求头携带：那个头从模板里摘掉，明文随
     * `apiKey` 字段携带，头名随 `apiKeyHeader`（`Authorization: Bearer` 即缺省，不带）。
     *
     * 分词支持单 / 双引号、反斜杠转义与反斜杠换行续行；引号未闭合整体失败。
     */
    parseCommand(text: string): Result<CurlCommandDraft, AppError> {
        const tokens: string[] = [];
        let current = "";
        let quote: "'" | '"' | null = null;
        let started = false;
        for (let index = 0; index < text.length; index += 1) {
            const char = text[index];
            if (quote === "'") {
                if (char === "'") quote = null;
                else current += char;
                continue;
            }
            if (quote === '"') {
                if (char === '"') {
                    quote = null;
                    continue;
                }
                if (char === "\\") {
                    const next = text[index + 1];
                    if (next == null) return parseFail("unterminated escape in double-quoted string");
                    index += 1;
                    if (next === "\n") continue;
                    if (next === "\r" && text[index + 1] === "\n") {
                        index += 1;
                        continue;
                    }
                    current += next;
                    continue;
                }
                current += char;
                continue;
            }
            if (char === "'" || char === '"') {
                quote = char;
                started = true;
                continue;
            }
            if (char === "\\") {
                const next = text[index + 1];
                if (next == null) {
                    current += char;
                    started = true;
                    continue;
                }
                index += 1;
                if (next === "\n") continue;
                if (next === "\r" && text[index + 1] === "\n") {
                    index += 1;
                    continue;
                }
                current += next;
                started = true;
                continue;
            }
            if (/\s/.test(char)) {
                if (started) {
                    tokens.push(current);
                    current = "";
                    started = false;
                }
                continue;
            }
            current += char;
            started = true;
        }
        if (quote != null) return parseFail(quote === "'" ? "unterminated single quote" : "unterminated double quote");
        if (started) tokens.push(current);
        if (tokens.length === 0) return parseFail("empty command");
        const executable = tokens[0].split(/[\\/]/).pop()?.toLowerCase();
        if (executable !== "curl" && executable !== "curl.exe") return parseFail("command must start with curl");

        let method: string | undefined;
        let url: string | undefined;
        let data: string | undefined;
        let getForm = false;
        const headerPairs: { readonly name: string; readonly value: string }[] = [];
        for (let index = 1; index < tokens.length; index += 1) {
            const token = tokens[index];
            switch (token) {
                case "-X":
                case "--request": {
                    const value = CurlImportParser.readOptionValue(tokens, index);
                    if (value == null) return parseFail(`missing value for ${token}`);
                    method = value;
                    index += 1;
                    break;
                }
                case "-H":
                case "--header": {
                    const value = CurlImportParser.readOptionValue(tokens, index);
                    if (value == null) return parseFail(`missing value for ${token}`);
                    const separator = value.indexOf(":");
                    if (separator <= 0) return parseFail(`invalid header (expected "Name: Value"): ${value}`);
                    headerPairs.push({
                        name: value.slice(0, separator).trim(),
                        value: value.slice(separator + 1).trim(),
                    });
                    index += 1;
                    break;
                }
                case "-d":
                case "--data":
                case "--data-raw":
                case "--data-binary": {
                    const value = CurlImportParser.readOptionValue(tokens, index);
                    if (value == null) return parseFail(`missing value for ${token}`);
                    data = data == null ? value : `${data}&${value}`;
                    index += 1;
                    break;
                }
                case "-G":
                case "--get":
                    getForm = true;
                    break;
                case "--url": {
                    const value = CurlImportParser.readOptionValue(tokens, index);
                    if (value == null) return parseFail(`missing value for ${token}`);
                    url = value;
                    index += 1;
                    break;
                }
                default:
                    if (token.startsWith("-")) return parseFail(`unsupported option: ${token}`);
                    if (url != null) return parseFail(`unexpected argument: ${token}`);
                    url = token;
            }
        }

        if (url == null || url.trim().length === 0) return parseFail("missing request URL");
        if (getForm) {
            if (method != null && method.toUpperCase() !== "GET") return parseFail("-G conflicts with a non-GET -X method");
            method = "GET";
            if (data != null && data.length > 0) url = `${url}${url.includes("?") ? "&" : "?"}${data}`;
            data = undefined;
        }
        const normalizedMethod = (method ?? (data == null ? "GET" : "POST")).toUpperCase();
        if (normalizedMethod !== "GET" && normalizedMethod !== "POST") return parseFail(`unsupported method: ${normalizedMethod} (only GET / POST)`);
        if (normalizedMethod === "GET" && data != null) return parseFail("GET requests cannot carry a body (use -G to convert -d into query parameters)");

        const secrets: string[] = [];
        for (const secret of CurlImportParser.findPlaintextSecrets(url)) Arrays.pushIfAbsent(secrets, secret);
        for (const header of headerPairs) {
            for (const secret of CurlImportParser.findPlaintextSecrets(`${header.name}: ${header.value}`)) Arrays.pushIfAbsent(secrets, secret);
        }
        if (data != null) {
            for (const secret of CurlImportParser.findPlaintextSecrets(data)) Arrays.pushIfAbsent(secrets, secret);
        }
        // nm-style: keep-branch — 入参不合法提前返回，拼草稿的主体放后面。
        if (secrets.length > 1) return parseFail("multiple distinct plaintext secrets detected; import them one at a time");
        const secret = secrets[0];
        // nm-style: keep-branch — 明文密钥只能由请求头携带，提前返回，拼草稿的主体放后面。
        if (secret != null && (url.includes(secret) || (data != null && data.includes(secret)))) return parseFail("plaintext secret must be carried by a request header, not the URL or body");

        const headers: Record<string, string> = {};
        let apiKeyHeader: string | undefined;
        for (const header of headerPairs) {
            if (secret != null && header.value.includes(secret)) {
                const scheme = header.value.replace(secret, "").trim().toLowerCase();
                // nm-style: keep-branch — 鉴权头的值只认「密钥」或「Bearer 密钥」，不认识的提前返回。
                if (scheme !== "" && !(scheme === "bearer" && header.name.toLowerCase() === "authorization")) return parseFail(`unsupported auth header (expected the key alone or "Bearer <key>"): ${header.name}`);
                if (header.name.toLowerCase() !== "authorization") apiKeyHeader = header.name;
                continue;
            }
            headers[header.name] = header.value;
        }
        return Result.ok({
            method: normalizedMethod,
            url,
            headers,
            ...(data == null ? {} : { defaultBody: data }),
            ...(secret == null ? {} : { apiKey: secret, ...(apiKeyHeader == null ? {} : { apiKeyHeader }) }),
        });
    },
} as const;

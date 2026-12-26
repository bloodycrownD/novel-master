/**
 * 一个准备发出去的 HTTP 请求：地址、请求头、请求体。
 *
 * @module api/common/net/http-request
 */

/** 请求头；同名请求头后设的覆盖先设的。 */
export type HttpHeaders = Readonly<Record<string, string>>;

/**
 * 设置请求头的方法每调一次返回一个新实例，原实例不变。
 */
export class HttpRequest {
    readonly url: string;
    /** 请求体原文；不带请求体的请求（GET）没有这一项。 */
    readonly body: string | undefined;
    readonly headers: HttpHeaders;

    constructor(url: string, body?: string, headers: HttpHeaders = {}) {
        this.url = url;
        this.body = body;
        this.headers = headers;
    }

    header(name: string, value: string): HttpRequest {
        return new HttpRequest(this.url, this.body, { ...this.headers, [name]: value });
    }

    /** 用户在服务商设置里额外填的请求头，盖在已知请求头之上。 */
    extraHeaders(extra: HttpHeaders | undefined): HttpRequest {
        return new HttpRequest(this.url, this.body, { ...this.headers, ...extra });
    }

    /** 声明请求体是 JSON。 */
    json(): HttpRequest {
        return this.header("Content-Type", "application/json");
    }
}

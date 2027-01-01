/**
 * `HttpUtil.fetchJson` / `fetchRaw` 在途请求：超时落 `Cancelled("timeout")`、按停落 `Cancelled("user-stop")`，
 * 按停后 fetch 交还中断才落定；业务失败在 `Completed(Result.err)`。
 *
 * @module test/infra/http-util-fetch-json
 */

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { HttpUtil } from "@/api/common/net/http-util.js";
import { DefaultLlmHttpClient } from "@/internal/infra/http/llm-http-client.js";
import { HttpRequest } from "@/api/common/net/http-request.js";
import { Cancelled, Completed } from "@/api/common/errors/outcome.js";
import { TransportRegistry, type HttpTransport } from "@/api/driver/transport.js";

type FetchCall = { url: string; signal: AbortSignal | null | undefined };

function abortError(): Error {
    return Object.assign(new Error("aborted"), { name: "AbortError" });
}

function registerFetch(fetch: (url: string, init: RequestInit) => Promise<Response>): FetchCall[] {
    const calls: FetchCall[] = [];
    TransportRegistry.register({ fetch: (url, init) => {
        calls.push({ url, signal: init.signal });
        return fetch(url, init);
    } } as unknown as HttpTransport);
    return calls;
}

const okJson = (): Promise<Response> => Promise.resolve(new Response(JSON.stringify({ ok: 1 }), { status: 200 }));

describe("HttpUtil.fetchJson 在途请求", () => {
    afterEach(() => TransportRegistry.clear());
    it("fetchRaw 成功：不判 2xx，原始响应原样交回", async () => {
        registerFetch(() => Promise.resolve(new Response("plain", { status: 404 })));
        const outcome = await HttpUtil.fetchRaw("https://example.test/rpc", { method: "POST", body: "{}" }).result;
        assert.ok(outcome instanceof Completed);
        assert.equal(outcome.value.ok, true);
        assert.equal(outcome.value.value.status, 404);
        assert.equal(outcome.value.value.bodyText, "plain");
    });

    it("fetchRaw 超时：Cancelled(timeout)；按停：Cancelled(user-stop)", async () => {
        const pending = (_url: string, init: RequestInit) => new Promise<Response>((_resolve, reject) => {
            init.signal?.addEventListener("abort", () => reject(abortError()));
        });
        registerFetch(pending);
        const timedOut = await HttpUtil.fetchRaw("https://example.test/rpc", { method: "POST" }, 10).result;
        assert.ok(timedOut instanceof Cancelled);
        assert.equal(timedOut.reason, "timeout");
        TransportRegistry.clear();
        registerFetch(pending);
        const stopped = HttpUtil.fetchRaw("https://example.test/rpc", { method: "POST" });
        await Promise.resolve();
        stopped.abort();
        const outcome = await stopped.result;
        assert.ok(outcome instanceof Cancelled);
        assert.equal(outcome.reason, "user-stop");
    });

    it("startFetchRaw：超时翻译回 Completed(Result.err)，用户按停仍是 Cancelled(user-stop)", async () => {
        const pending = (_url: string, init: RequestInit) => new Promise<Response>((_resolve, reject) => {
            init.signal?.addEventListener("abort", () => reject(abortError()));
        });
        const client = new DefaultLlmHttpClient();
        registerFetch(pending);
        const timedOut = await client.startFetchRaw(new HttpRequest("https://example.test/rpc", "{}"), 10).result;
        assert.ok(timedOut instanceof Completed);
        assert.equal(timedOut.value.ok, false);
        assert.match(timedOut.value.error.message, /请求超时/);
        TransportRegistry.clear();
        registerFetch(pending);
        const stopped = client.startFetchRaw(new HttpRequest("https://example.test/rpc", "{}"), 10_000);
        await Promise.resolve();
        stopped.abort();
        const outcome = await stopped.result;
        assert.ok(outcome instanceof Cancelled);
        assert.equal(outcome.reason, "user-stop");
    });


    it("成功：Completed(Result.ok(解析后的 JSON))", async () => {
        registerFetch(() => okJson());
        const request = HttpUtil.fetchJson("https://example.test/models", { method: "GET" });
        const outcome = await request.result;
        assert.ok(outcome instanceof Completed);
        assert.equal(outcome.value.ok, true);
        assert.deepEqual(outcome.value.unwrapOr(null), { ok: 1 });
    });

    it("非 2xx：Completed(Result.err(PROVIDER_HTTP_ERROR))", async () => {
        registerFetch(() => Promise.resolve(new Response("boom", { status: 500 })));
        const outcome = await HttpUtil.fetchJson("https://example.test/models", { method: "GET" }, 1000, "provider-a").result;
        assert.ok(outcome instanceof Completed);
        assert.equal(outcome.value.ok, false);
        assert.equal(outcome.value.error.key, "PROVIDER_HTTP_ERROR");
    });

    it("起工前按停：fetch 没有发出，落 Cancelled(user-stop)", async () => {
        const calls = registerFetch(() => okJson());
        const request = HttpUtil.fetchJson("https://example.test/models", { method: "GET" });
        request.abort();
        const outcome = await request.result;
        assert.ok(outcome instanceof Cancelled);
        assert.equal(outcome.reason, "user-stop");
        assert.equal(calls.length, 0);
    });

    it("跑到一半按停：fetch 交还中断后落 Cancelled(user-stop)", async () => {
        registerFetch((_url, init) => new Promise<Response>((_resolve, reject) => {
            init.signal?.addEventListener("abort", () => reject(abortError()));
        }));
        const request = HttpUtil.fetchJson("https://example.test/models", { method: "GET" });
        let settled = false;
        const observing = request.result.then((outcome) => {
            settled = true;
            return outcome;
        });
        await Promise.resolve();
        request.abort();
        const outcome = await observing;
        assert.ok(settled);
        assert.ok(outcome instanceof Cancelled);
        assert.equal(outcome.reason, "user-stop");
    });

    it("超时：到点落 Cancelled(timeout)，之后的按停不改原因", async () => {
        registerFetch((_url, init) => new Promise<Response>((_resolve, reject) => {
            init.signal?.addEventListener("abort", () => reject(abortError()));
        }));
        const request = HttpUtil.fetchJson("https://example.test/models", { method: "GET" }, 10);
        const outcome = await request.result;
        request.abort();
        assert.ok(outcome instanceof Cancelled);
        assert.equal(outcome.reason, "timeout");
    });

    it("完成后再按停：结果不变", async () => {
        registerFetch(() => okJson());
        const request = HttpUtil.fetchJson("https://example.test/models", { method: "GET" });
        const outcome = await request.result;
        request.abort();
        assert.ok(outcome instanceof Completed);
        assert.equal(outcome.value.ok, true);
    });
});

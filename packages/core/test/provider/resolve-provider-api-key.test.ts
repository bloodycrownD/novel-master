import {  describe, it  } from "node:test";
import assert from "node:assert/strict";
import {  BUILTIN_PROVIDER_UUID_OPENAI, BUILTIN_PROVIDER_UUID_OPENCODE, BuiltinProviders  } from "../../src/internal/domain/model/provider/builtin-providers.js";
import {  ProviderManager  } from "../../src/internal/domain/manager/provider/provider.manager.js";
import {  LlmProvider  } from "../../src/api/model/provider/provider.js";
import {  freshCore, registerInternalRow  } from "../helpers/fresh-core.js";
import {  Result  } from "../../src/api/common/errors/result.js";
import type { TdbcConnection } from "@novel-master/core/driver/tdbc";
import {  unwrap  } from "../helpers/result-unwrap.js";

function providerEntity(id: string, builtinKey: string | null): LlmProvider {
    return new LlmProvider(id, builtinKey, "openai", "https://example.com/v1", id, {}, {}, builtinKey != null, 0, 0);
}

function wireCore(secrets: Record<string, string>, rows: readonly LlmProvider[]): void {
    freshCore({} as TdbcConnection);
    registerInternalRow("secretManager", {
        queryByRef: async (ref: string) => Result.ok(secrets[ref] ?? null),
        queryByRefs: async (refs: readonly string[]) => {
            const found: Record<string, string> = {};
            for (const ref of refs) {
                if (secrets[ref] != null) found[ref] = secrets[ref]!;
            }
            return Result.ok(found);
        },
    } as never);
    registerInternalRow("providerRepository", {
        queryAll: async () => Result.ok([...rows]),
        queryById: async (id: string) => Result.ok(rows.find((row) => row.id === id) ?? null),
    } as never);
}

describe("builtinDefaultApiKey", () => {
    it("returns public for opencode only", () => {
        assert.equal(BuiltinProviders.defaultApiKey("opencode"), "public");
        assert.equal(BuiltinProviders.defaultApiKey("openai"), undefined);
    });
});

describe("ProviderManager.queryWithApiKey", () => {
    it("uses stored secret key when set", async () => {
        const secrets = { [`provider/${BUILTIN_PROVIDER_UUID_OPENAI}/apiKey`]: "user-key" };
        wireCore(secrets, [providerEntity(BUILTIN_PROVIDER_UUID_OPENAI, "openai")]);
        const resolved = unwrap(await new ProviderManager().queryWithApiKey(BUILTIN_PROVIDER_UUID_OPENAI));
        assert.equal(resolved.apiKey, "user-key");
        assert.equal(resolved.provider.id, BUILTIN_PROVIDER_UUID_OPENAI);
    });

    it("falls back to builtin default for opencode（按 builtin_key）", async () => {
        wireCore({}, [providerEntity(BUILTIN_PROVIDER_UUID_OPENCODE, "opencode")]);
        const resolved = unwrap(await new ProviderManager().queryWithApiKey(BUILTIN_PROVIDER_UUID_OPENCODE));
        assert.equal(resolved.apiKey, "public");
    });

    it("prefers stored secret over builtin default", async () => {
        const secrets = { [`provider/${BUILTIN_PROVIDER_UUID_OPENCODE}/apiKey`]: "paid-key" };
        wireCore(secrets, [providerEntity(BUILTIN_PROVIDER_UUID_OPENCODE, "opencode")]);
        const resolved = unwrap(await new ProviderManager().queryWithApiKey(BUILTIN_PROVIDER_UUID_OPENCODE));
        assert.equal(resolved.apiKey, "paid-key");
    });

    it("returns PROVIDER_API_KEY_NOT_SET without stored secret or builtin default", async () => {
        wireCore({}, [providerEntity(BUILTIN_PROVIDER_UUID_OPENAI, "openai")]);
        const resolved = await new ProviderManager().queryWithApiKey(BUILTIN_PROVIDER_UUID_OPENAI);
        assert.equal(resolved.ok, false);
        if (!resolved.ok) {
            assert.equal(resolved.error.key, "PROVIDER_API_KEY_NOT_SET");
            assert.equal(
                resolved.error.details?.detail,
                `API key not set for provider ${BUILTIN_PROVIDER_UUID_OPENAI}. Configure it in provider settings.`,
            );
            assert.equal(resolved.error.details?.providerId, BUILTIN_PROVIDER_UUID_OPENAI);
        }
    });

    it("returns PROVIDER_NOT_FOUND when the provider row does not exist", async () => {
        wireCore({}, []);
        const resolved = await new ProviderManager().queryWithApiKey(BUILTIN_PROVIDER_UUID_OPENAI);
        assert.equal(resolved.ok, false);
        if (!resolved.ok) {
            assert.equal(resolved.error.key, "PROVIDER_NOT_FOUND");
        }
    });
});

describe("ProviderManager.queryAll apiKeyStatus", () => {
    it("is set for opencode without stored secret（内置默认 key 回落）", async () => {
        wireCore({}, [providerEntity(BUILTIN_PROVIDER_UUID_OPENCODE, "opencode")]);
        const items = unwrap(await new ProviderManager().queryAll());
        assert.equal(items[0]?.apiKeyStatus, "set");
    });

    it("is not set for openai without stored secret", async () => {
        wireCore({}, [providerEntity(BUILTIN_PROVIDER_UUID_OPENAI, "openai")]);
        const items = unwrap(await new ProviderManager().queryAll());
        assert.equal(items[0]?.apiKeyStatus, "not set");
    });

    it("is set for openai when stored secret exists", async () => {
        wireCore({ [`provider/${BUILTIN_PROVIDER_UUID_OPENAI}/apiKey`]: "sk-live" }, [
            providerEntity(BUILTIN_PROVIDER_UUID_OPENAI, "openai"),
        ]);
        const items = unwrap(await new ProviderManager().queryAll());
        assert.equal(items[0]?.apiKeyStatus, "set");
    });
});

import {  describe, it  } from "node:test";
import assert from "node:assert/strict";
import {  BUILTIN_PROVIDER_UUID_OPENAI, BUILTIN_PROVIDER_UUID_OPENCODE, BuiltinProviders  } from "../../src/internal/domain/model/provider/builtin-providers.js";
import {  ProviderApiKey  } from "../../src/internal/domain/manager/provider/resolve-provider-api-key.manager.js";
import type { SecretStore } from "@/internal/domain/model/sksp/secret-store.js";

function memorySecretStore(): SecretStore {
    const map = new Map<string, string>();
    return {
        async get(ref) {
            return map.get(ref) ?? null;
        },
        async has(ref) {
            return map.has(ref);
        },
        async set(ref, plain) {
            map.set(ref, plain);
        },
        async delete(ref) {
            return map.delete(ref);
        },
    };
}

async function resolvedKey(provider: Parameters<typeof ProviderApiKey.resolve>[0], secrets: SecretStore): Promise<string> {
    const resolved = await ProviderApiKey.resolve(provider, secrets);
    if (!resolved.ok) {
        assert.fail(resolved.error.message);
    }
    return resolved.value;
}

describe("builtinDefaultApiKey", () => {
    it("returns public for opencode only", () => {
        assert.equal(BuiltinProviders.defaultApiKey("opencode"), "public");
        assert.equal(BuiltinProviders.defaultApiKey("openai"), undefined);
    });
});

describe("resolveProviderApiKey", () => {
    it("uses SKSP key when set", async () => {
        const secrets = memorySecretStore();
        await secrets.set(`provider/${BUILTIN_PROVIDER_UUID_OPENAI}/apiKey`, "user-key");
        const key = await resolvedKey({ id: BUILTIN_PROVIDER_UUID_OPENAI, secretRef: null, builtinKey: "openai" }, secrets);
        assert.equal(key, "user-key");
    });

    it("falls back to builtin default for opencode（按 builtin_key）", async () => {
        const secrets = memorySecretStore();
        const key = await resolvedKey({ id: BUILTIN_PROVIDER_UUID_OPENCODE, secretRef: null, builtinKey: "opencode" }, secrets);
        assert.equal(key, "public");
    });

    it("prefers SKSP over builtin default", async () => {
        const secrets = memorySecretStore();
        await secrets.set(`provider/${BUILTIN_PROVIDER_UUID_OPENCODE}/apiKey`, "paid-key");
        const key = await resolvedKey({ id: BUILTIN_PROVIDER_UUID_OPENCODE, secretRef: null, builtinKey: "opencode" }, secrets);
        assert.equal(key, "paid-key");
    });

    it("returns PROVIDER_API_KEY_NOT_SET without sksp or builtin default", async () => {
        const secrets = memorySecretStore();
        const resolved = await ProviderApiKey.resolve({ id: BUILTIN_PROVIDER_UUID_OPENAI, secretRef: null, builtinKey: "openai" }, secrets);
        assert.equal(resolved.ok, false);
        if (!resolved.ok) {
            assert.equal(resolved.error.key, "PROVIDER_API_KEY_NOT_SET");
            assert.deepEqual(resolved.error.details, { providerId: BUILTIN_PROVIDER_UUID_OPENAI, detail: `API key not set for provider ${BUILTIN_PROVIDER_UUID_OPENAI}. Configure it in provider settings.` });
        }
    });
});

describe("providerApiKeyIsConfigured", () => {
    it("is true for opencode without sksp", async () => {
        const secrets = memorySecretStore();
        assert.equal(await ProviderApiKey.isConfigured({ id: BUILTIN_PROVIDER_UUID_OPENCODE, secretRef: null, builtinKey: "opencode" }, secrets), true);
    });

    it("is false for openai without sksp", async () => {
        const secrets = memorySecretStore();
        assert.equal(await ProviderApiKey.isConfigured({ id: BUILTIN_PROVIDER_UUID_OPENAI, secretRef: null, builtinKey: "openai" }, secrets), false);
    });
});

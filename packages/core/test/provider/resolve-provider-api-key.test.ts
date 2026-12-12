import {  describe, it  } from "node:test";
import assert from "node:assert/strict";
import {  unwrap  } from "../helpers/result-unwrap.js";
import {  BUILTIN_PROVIDER_UUID_OPENAI, BUILTIN_PROVIDER_UUID_OPENCODE, BuiltinProviders  } from "../../src/internal/domain/model/provider/builtin-providers.js";
import {  ProviderApiKey  } from "../../src/internal/domain/manager/provider/resolve-provider-api-key.manager.js";
import {  ProviderManager  } from "../../src/internal/domain/manager/provider/provider.manager.js";
import {  CoreServices  } from "@novel-master/core/registry";
import {  freshCore, getInternalRow, registerInternalRow  } from "../helpers/fresh-core.js";
import {  Result  } from "../../src/api/common/errors/either.js";
import type { LlmProvider } from "../../src/api/model/provider/provider.js";
import type { TdbcConnection } from "@novel-master/core/driver/tdbc";
import {  SqliteProviderRepository  } from "../../src/internal/domain/repo/provider/impl/sqlite-provider.repository.js";
import type { ProviderRepository } from "../../src/internal/domain/repo/provider/port/provider.port.js";
import type { SecretStore } from "../../src/internal/domain/model/sksp/secret-store.js";

/** di 测试改道（对象装配方案「测试」节）：ProviderApiKey / ProviderManager 的依赖改类内取值属性经
 * CoreInternal 取——本用例无库，conn 用空壳占位（本测试路径不消费连接条目）；secretStore 假件
 * 经 register 进条目，provider 仓储假件经假 repos 行拦截 SqliteProviderRepository、其余转投真 repos。 */
function wireCore(secrets: SecretStore, providers: ProviderRepository): void {
    freshCore({} as TdbcConnection);
    CoreServices.register("secretStore", secrets);
    const realRepos = getInternalRow("repos");
    registerInternalRow("repos", {
        get: (ctor, ...rest) => ctor === SqliteProviderRepository ? (providers as unknown as InstanceType<typeof ctor>) : realRepos.get(ctor, ...rest),
        execute: (fn) => realRepos.execute(fn),
        executeForResult: (fn) => realRepos.executeForResult(fn),
    } as typeof realRepos);
}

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

async function resolvedKey(provider: Parameters<ProviderApiKey["resolve"]>[0], secrets: SecretStore): Promise<string> {
    wireCore(secrets, { async list() { return Result.ok([]); } } as unknown as ProviderRepository);
    const resolved = await getInternalRow("providerApiKey").resolve(provider);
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
        wireCore(secrets, { async list() { return Result.ok([]); } } as unknown as ProviderRepository);
        const resolved = await getInternalRow("providerApiKey").resolve({ id: BUILTIN_PROVIDER_UUID_OPENAI, secretRef: null, builtinKey: "openai" });
        assert.equal(resolved.ok, false);
        if (!resolved.ok) {
            assert.equal(resolved.error.key, "PROVIDER_API_KEY_NOT_SET");
            assert.deepEqual(resolved.error.details, { providerId: BUILTIN_PROVIDER_UUID_OPENAI, detail: `API key not set for provider ${BUILTIN_PROVIDER_UUID_OPENAI}. Configure it in provider settings.` });
        }
    });
});

describe("providerApiKeyIsConfigured（经 ProviderManager.list 公开入口）", () => {
    function fakeProviderRow(id: string, builtinKey: string | null): LlmProvider {
        return { id, builtinKey, protocol: "openai", baseUrl: "https://example.com/v1", displayName: id, secretRef: null, headers: {}, bodyParams: {}, isBuiltin: builtinKey != null, createdAtMs: 0, updatedAtMs: 0 };
    }
    function listManager(rows: readonly LlmProvider[], secrets: SecretStore): ProviderManager {
        wireCore(secrets, { async list() { return Result.ok([...rows]); } } as unknown as ProviderRepository);
        return new ProviderManager();
    }

    it("is true for opencode without sksp（内置默认 key 回落）", async () => {
        const secrets = memorySecretStore();
        const items = unwrap(await listManager([fakeProviderRow(BUILTIN_PROVIDER_UUID_OPENCODE, "opencode")], secrets).list());
        assert.equal(items[0]?.apiKeyStatus, "set");
    });

    it("is false for openai without sksp（builtin_key 无默认 key）", async () => {
        const secrets = memorySecretStore();
        const items = unwrap(await listManager([fakeProviderRow(BUILTIN_PROVIDER_UUID_OPENAI, "openai")], secrets).list());
        assert.equal(items[0]?.apiKeyStatus, "not set");
    });
});

import {  describe, it  } from "node:test";
import assert from "node:assert/strict";
import {  CompositeSecretStore, EnvSecretStore  } from "../../../src/internal/domain/manager/sksp/sksp-factory.manager.js";
import type { SecretStore } from "../../../src/internal/domain/model/sksp/secret-store.js";
import {  freshCore, getInternalRow, registerInternalRow  } from "../../helpers/fresh-core.js";
import type { TdbcConnection } from "@novel-master/core/driver/tdbc";

/**
 * di 测试改道（对象装配方案「测试」节）：CompositeSecretStore 补成类后 db / env
 * 在类内经取值属性取条目（skspDb 条目；skspEnv 可选条目）——假件经 freshCore
 * 装一代 + register 条目后取 secretStore 行（行体零参 new，每代现造）。
 */
function compositeWith(db: SecretStore, env: unknown): CompositeSecretStore {
    freshCore({} as TdbcConnection);
    registerInternalRow("skspDb", db);
    registerInternalRow("skspEnv", env as never);
    return getInternalRow("secretStore");
}

function memoryStore(initial?: Record<string, string>): SecretStore {
    const map = new Map(Object.entries(initial ?? {}));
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

describe("SkspFactory.createCompositeSecretStore", () => {
    it("prefers env over db on get", async () => {
        const db = memoryStore({ "provider/openai/apiKey": "db-key" });
        const env = {
            async get(ref: string) {
                if (ref === "provider/openai/apiKey") {
                    return "env-key";
                }
                return null;
            },
            async has(ref: string) {
                const v = await this.get(ref);
                return v !== null && v !== "";
            },
        };
        const composite = compositeWith(db, env);
        assert.equal(await composite.get("provider/openai/apiKey"), "env-key");
    });

    it("falls back to db when env returns null", async () => {
        const db = memoryStore({ "provider/openai/apiKey": "db-key" });
        const env = {
            async get() {
                return null;
            },
            async has() {
                return false;
            },
        };
        const composite = compositeWith(db, env);
        assert.equal(await composite.get("provider/openai/apiKey"), "db-key");
    });

    it("falls back to db when env is empty string", async () => {
        const key = "NOVEL_MASTER_PROVIDER_OPENAI_API_KEY";
        delete process.env[key];
        process.env[key] = "";
        try {
            const db = memoryStore({ "provider/openai/apiKey": "db-key" });
            const composite = compositeWith(db, new EnvSecretStore());
            assert.equal(await composite.get("provider/openai/apiKey"), "db-key");
            assert.equal(await composite.has("provider/openai/apiKey"), true);
        } finally {
            delete process.env[key];
        }
    });

    it("set/delete only touch db", async () => {
        const db = memoryStore();
        const env = {
            async get() {
                return "env-only";
            },
            async has() {
                return true;
            },
        };
        const composite = compositeWith(db, env);
        await composite.set("provider/x/apiKey", "stored");
        assert.equal(await db.get("provider/x/apiKey"), "stored");
        assert.equal(await composite.get("provider/x/apiKey"), "env-only");
    });
});

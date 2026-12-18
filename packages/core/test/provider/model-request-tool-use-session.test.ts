import {  outcomeValue  } from "../helpers/outcome-value.js";
import {  unwrap  } from "../helpers/result-unwrap.js";
import {  BUILTIN_PROVIDER_UUID_ANTHROPIC  } from "../../src/internal/domain/model/provider/builtin-providers.js";
import assert from "node:assert/strict";
import {  describe, it, mock  } from "node:test";
import { TextBlocks } from "@novel-master/core/model/chat";
import {  freshCore, registerInternalRow  } from "../helpers/fresh-core.js";
import type { SecretStore } from "../../src/api/driver/sksp.js";
import {  TransportRegistry  } from "../../src/api/driver/transport.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";
import {  AbortScopeFactory  } from "../../src/internal/domain/component/abort/abort-scope-factory.js";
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


novelMasterTestFixture();

describe("ModelRequestService tool_use session round-trip", () => {
    it("persists tool_use block after request with history", async () => {
        const fetchFn = mock.fn(async () => {
            return new Response(
                JSON.stringify({
                    content: [
                        {
                            type: "tool_use",
                            id: "tu_1",
                            name: "grep",
                            input: { pattern: "foo" },
                        },
                        { type: "text", text: "" },
                        { type: "text", text: "done" },
                    ],
                }),
                { status: 200, headers: { "Content-Type": "application/json" } },
            );
        });
        TransportRegistry.register({ name: "test", fetch: fetchFn as typeof fetch, postSse: async () => undefined });

        const ctx = getNovelMasterTestContext();
        const secrets = memorySecretStore();
        const core = freshCore(ctx.conn);
        registerInternalRow("compositeSecretStore", secrets);
        const bundle = { providerModels: core.get("providerModelService"), modelRequests: core.get("modelRequestService") };
        await secrets.set(`provider/${BUILTIN_PROVIDER_UUID_ANTHROPIC}/apiKey`, "sk-ant-test");
        const model = unwrap(await bundle.providerModels.save(BUILTIN_PROVIDER_UUID_ANTHROPIC, "claude-3-5-sonnet"));

        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        unwrap(await ctx.messages.append(session.id, "user", TextBlocks.of("find foo")));

        const history = (outcomeValue(await ctx.messages.listBySession(session.id))).filter(
            (m) => !m.hidden,
        );
        const result = unwrap(await bundle.modelRequests.request(
            model.id,
            "find foo",
            { history, scope: AbortScopeFactory.create() },
        ));

        const saved = unwrap(await ctx.messages.append(session.id, "assistant", {
            blocks: result.blocks,
        }));
        const reloaded = unwrap(await ctx.messages.get(saved.id));
        const toolUse = reloaded.content.blocks.find((b) => b.type === "tool_use");
        assert.ok(toolUse);
        assert.equal(toolUse.type === "tool_use" && toolUse.id, "tu_1");
        assert.equal(toolUse.type === "tool_use" && toolUse.name, "grep");
        assert.ok(
            !reloaded.content.blocks.some(
                (b) => b.type === "text" && b.text === "",
            ),
        );
        TransportRegistry.clear();
    });
});

import {  unwrap  } from "../helpers/result-unwrap.js";
import {  BUILTIN_PROVIDER_UUID_ANTHROPIC  } from "../../src/internal/domain/model/provider/builtin-providers.js";
import assert from "node:assert/strict";
import {  describe, it, mock  } from "node:test";
import { TextBlocks } from "@novel-master/core/model/message";
import {  freshCore  } from "../helpers/fresh-core.js";
import {  TransportRegistry  } from "../../src/api/driver/transport.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";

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
        const core = freshCore(ctx.conn);
        const providers = core.get("providerService");
        const models = core.get("modelService");
        const modelRequests = core.get("modelRequestService");
        unwrap(await providers.update({ id: BUILTIN_PROVIDER_UUID_ANTHROPIC, apiKey: "sk-ant-test" }));
        const model = unwrap(await models.insert({
            providerId: BUILTIN_PROVIDER_UUID_ANTHROPIC,
            vendorModelId: "claude-3-5-sonnet",
        }));

        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        unwrap(await ctx.messages.append(session.id, "user", new TextBlocks("find foo")));

        const history = (unwrap(await ctx.messages.listBySession(session.id))).filter(
            (m) => !m.hidden,
        );
        const result = unwrap(await modelRequests.request({
            savedModelId: model.id,
            messages: history,
        }).result);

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

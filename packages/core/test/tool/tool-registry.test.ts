import assert from "node:assert/strict";
import { AssertionError } from "../../src/api/common/util/assert.js";
import { Result } from "../../src/api/common/errors/result.js";
import {  describe, it  } from "node:test";
import { mountToolRegistry } from "../helpers/split-tool-registry.js";

describe("ToolRegistry", () => {
    it("registers and resolves tools", () => {
        const registry = mountToolRegistry();
        registry.register({
            name: "test.echo",
            description: () => "echo",
            inputSchema: { type: "object", properties: { x: { type: "number" } }, required: ["x"] },
            outputSchema: { type: "object", properties: { x: { type: "number" } }, required: ["x"] },
            async run(input: { x: number }) {
                return Result.ok(input);
            },
        });

        assert.deepEqual(registry.list(), ["test.echo"]);
        assert.ok(registry.get("test.echo"));
    });

    it("rejects duplicate registration", () => {
        const registry = mountToolRegistry();
        registry.register({
            name: "dup",
            description: () => "dup",
            inputSchema: { type: "object", properties: {} },
            async run() {
                return Result.ok(null);
            },
        });
        assert.throws(
            () =>
                registry.register({
                    name: "dup",
                    description: () => "dup2",
                    inputSchema: { type: "object", properties: {} },
                    async run() {
                        return Result.ok(null);
                    },
                }),
            (e) => e instanceof AssertionError && e.message.includes("Tool already registered: dup"),
        );
    });

    it("unregisters tools", () => {
        const registry = mountToolRegistry();
        registry.register({
            name: "x",
            description: () => "x",
            inputSchema: { type: "object", properties: {} },
            async run() {
                return Result.ok(null);
            },
        });
        assert.equal(registry.unregister("x"), true);
        assert.equal(registry.get("x"), undefined);
    });
});


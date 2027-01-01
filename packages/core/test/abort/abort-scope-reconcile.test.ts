/**
 * 同一个控制器可以挂多个作用域：它们各是各的实例，靠控制器的信号一起停；
 * 挂了上级的作用域另跟上级级联。外部信号先停、监听后到的情况由检查点补按。
 */
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";

import {AbortScope} from "../../src/api/common/cancel/abort-scope.js";

describe("同一控制器上的多个作用域与上级级联", () => {
    it("同一控制器的两个作用域是两个实例；controller.abort() 后都停，原因都是 user-stop", () => {
        const controller = new AbortController();
        const first = new AbortScope({controller});
        const second = new AbortScope({controller});

        assert.notEqual(second, first);
        controller.abort();

        assert.equal(first.reason, "user-stop");
        assert.equal(second.reason, "user-stop");
        assert.equal(first.checkpoint()?.kind, "cancelled");
    });

    it("一个作用域 abort() 会经控制器信号停掉同控制器的另一个", () => {
        const controller = new AbortController();
        const first = new AbortScope({controller});
        const second = new AbortScope({controller});

        first.abort();

        assert.equal(second.reason, "user-stop");
        assert.equal(controller.signal.aborted, true);
    });

    it("挂了上级的作用域跟上级级联：parent.abort → 本作用域 reason=parent，控制器信号跟着按下", () => {
        const controller = new AbortController();
        const parent = new AbortScope();
        const scope = new AbortScope({controller, parent});

        parent.abort("parent");

        assert.equal(scope.reason, "parent");
        assert.equal(controller.signal.aborted, true);
    });

    it("控制器已停才建作用域：建立即 user-stop，不等事件", () => {
        const controller = new AbortController();
        controller.abort();

        const scope = new AbortScope({controller});

        assert.equal(scope.reason, "user-stop");
        assert.deepEqual(scope.checkpoint(), {kind: "cancelled", reason: "user-stop"});
    });
});

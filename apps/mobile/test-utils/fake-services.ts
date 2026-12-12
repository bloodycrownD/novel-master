/**
 * 服务登记表（`@/lib/service/registry`）的公共测试替身：模块槽版（spec §10.1）。
 *
 * 树内组件从旧 services holder / RuntimeHolder 切到 registry 取件后，测试不再
 * provide 整份 ServiceSet，而是按槽给替身：测试文件 `jest.mock('@/lib/service/registry')`，
 * 工厂内 require 本模块，把 `Services.get` 接到 {@link fakeGet} 上；用例里用
 * {@link fakeServices} 逐槽填替身实例，beforeEach 调 {@link resetFakeServices}
 * 保证用例之间不串槽。旧 mock services 与 mock registry 允许并存（双 jest.mock），
 * 树内哪个组件切了 registry，该测试同批补哪个槽。
 *
 * 读到没填过的槽直接抛（不变量破坏）：组件取了测试没配的依赖，静默 undefined
 * 会把失败推迟到渲染深处；红在读槽这一下，缺哪个名字一秒定位。
 */
import {AssertionError} from '@novel-master/core/common';

/** 槽表：键与登记表的服务行/条目名同空间（'chatMessages'、'uiPrefRepo'……）。 */
const slots = new Map<string, unknown>();

/**
 * 填槽：给名字放替身实例（同名后填覆盖前填；清场统一走 resetFakeServices）。
 * 测试文件经 jest.mock 工厂内 `require('../test-utils/fake-services')` 取用。
 */
export function fakeServices(name: string, value: unknown): void {
    slots.set(name, value);
}

/** 读槽：接在 jest.mock 的 `Services.get` 上；槽没填即抛，缺哪个名字看消息就知道。 */
export function fakeGet(name: string): unknown {
    const value = slots.get(name);
    if (value === undefined) {
        // nm-throw: keep — 不变量破坏（测试漏配依赖槽），同 services.ts/repositories.ts 口径走 AssertionError，不占产品码。
        throw new AssertionError(`fake-services 未填槽：${name}——组件已切 registry 取件，测试需先 fakeServices('${name}', 替身)`);
    }
    return value;
}

/** 重置：清空全部槽（用例 beforeEach 调用，防止上一个用例的替身漏进下一个）。 */
export function resetFakeServices(): void {
    slots.clear();
}

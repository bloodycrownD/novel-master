/**
 * react-test-renderer 的最小类型声明（测试专用）。
 *
 * react-test-renderer 是根 node_modules 的传递依赖（随 react-devtools-core 等
 * 引入），未随包声明类型。desktop 测试只用到 create / update / root /
 * findByProps / findAll / unmount 这几个 API，这里给最小结构声明，避免编辑器与
 * 未来测试目录纳入 typecheck 时报缺模块。
 */
declare module "react-test-renderer" {
    export type TestInstance = {
        /** host 元素的标签名（"input" / "select" …）；组件节点为 undefined/null。 */
        readonly type: string | null;
        readonly children: Array<TestInstance | string>;
        /**
         * 测试专用视图：事件 handler 按测试用法声明为必有（定位到节点就是为了
         * 调用，漏绑时运行时 TypeError 直接红，不需要类型层再兜一层）；
         * 其余 props（className / data-* / value …）走 index 读出 unknown。
         */
        props: {
            onClick: () => void;
            onMouseEnter: () => void;
            onMouseLeave: () => void;
            onChange: (event: { target: { value: string } }) => void;
            [key: string]: unknown;
        };
        findAll(
            predicate: (node: TestInstance) => boolean,
            options?: { deep: boolean },
        ): TestInstance[];
    };
    export type ReactTestRendererRoot = TestInstance & {
        findByProps(props: Record<string, unknown>): TestInstance;
        /** 按 host 元素标签名找节点（TestInstance.type 为标签名；组件节点为 null）。 */
        findByType(type: string | null): TestInstance;
        findAllByProps(
            props: Record<string, unknown>,
            options?: { deep: boolean },
        ): TestInstance[];
    };
    export type ReactTestRenderer = {
        root: ReactTestRendererRoot;
        /** 渲染树快照（host 节点树，children 为字符串或嵌套节点）。 */
        toJSON(): unknown;
        /** 用新元素重渲染（props 变化驱动重渲染，读 effect 后的最新值）。 */
        update(element: import("react").ReactElement): void;
        unmount(): void;
    };
    const TestRenderer: {
        create(element: import("react").ReactElement): ReactTestRenderer;
    };
    export default TestRenderer;
}

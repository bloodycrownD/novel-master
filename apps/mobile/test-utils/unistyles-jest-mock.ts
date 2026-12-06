/**
 * exp/unistyles 的 jest 全局替身：以官方 mocks（react-native-unistyles/mocks）为底本，
 * 把 StyleSheet.create 从「剥掉 variants」升级为「按库语义就地解析 variants / compoundVariants」。
 *
 * 为什么不用官方 mocks：官方按文档把 variants / compoundVariants 整体剥掉、useVariants 原样
 * 返回——迁移到 variants 的组件在 Jest 下拿不到色面，「tone×variant → token」的映射 guard
 * （ui-tabs-badge、preference-row-core 的徽标色对断言）无法成立。本替身在官方 stub 面之上
 * （miniRuntime 全 0、getTheme/useUnistyles 取首个注册主题）补上解析，其余行为与官方一致。
 *
 * 顺序要求：setupFiles 里本文件必须在 src/ui/theme/unistyles.ts（StyleSheet.configure）之前；
 * 每个测试文件的 setupFiles 都会重新 configure 真实明暗主题，个别文件（ui-tabs-badge 的
 * sentinel 主题）在本文件内的临时覆盖只影响本文件，下一文件的 setupFiles 会自动刷新注册表。
 *
 * babel 的 jest-hoist 不允许 jest.mock 工厂引用外层变量，全部状态与助手收在工厂体内
 * （官方 mocks 同款做法）；注册表挂 globalThis 才能在 configure 与解析之间共享。
 */
type GlobalWithRegistry = typeof globalThis & {__UNISTYLES_MOCK_REGISTRY__?: {themes: Record<string, Record<string, unknown>>; breakpoints: Record<string, unknown>}};
type Registry = {themes: Record<string, Record<string, unknown>>; breakpoints: Record<string, unknown>};
type StyleWithVariants = {variants?: Record<string, Record<string, unknown>>; compoundVariants?: ReadonlyArray<Record<string, unknown>>} & Record<string, unknown>;
// jest-hoist 连 as 强转里的内联函数类型参数名都当越界变量拦，函数型强转一律用这里的别名。
type ThemeFn = (theme: unknown, rt: unknown) => Record<string, unknown>;
type StyleFn = (...args: ReadonlyArray<unknown>) => StyleWithVariants;

jest.mock('react-native-nitro-modules', () => ({
    NitroModules: {
        createHybridObject: () => ({
            add: () => {},
            init: () => {},
            addChangeListener: () => () => {},
            createHybridStatusBar: () => ({
                setStyle: () => {},
            }),
            createHybridNavigationBar: () => {},
        }),
    },
}));

jest.mock('react-native-unistyles', () => {
    const React = require('react');

    const _REGISTRY = ((globalThis as GlobalWithRegistry).__UNISTYLES_MOCK_REGISTRY__ ??= {themes: {}, breakpoints: {}} as Registry);

    const miniRuntime = {
        themeName: undefined,
        breakpoint: undefined,
        hasAdaptiveThemes: false,
        colorScheme: 'unspecified',
        contentSizeCategory: 'Medium',
        insets: {top: 0, left: 0, right: 0, bottom: 0, ime: 0},
        pixelRatio: 1,
        fontScale: 1,
        rtl: false,
        isLandscape: false,
        isPortrait: true,
        navigationBar: {width: 0, height: 0},
        screen: {width: 0, height: 0},
        statusBar: {width: 0, height: 0},
    };

    const unistylesRuntime = {
        colorScheme: 'unspecified',
        contentSizeCategory: 'Medium',
        orientation: 'portrait',
        isPortrait: true,
        isLandscape: false,
        breakpoints: {},
        dispose: () => {},
        equals: () => false,
        name: 'UnistylesRuntimeMock',
        miniRuntime: miniRuntime,
        statusBar: {height: 0, width: 0, name: 'StatusBarMock', equals: () => false, setHidden: () => {}, setStyle: () => {}},
        navigationBar: {height: 0, width: 0, name: 'NavigationBarMock', equals: () => false, setHidden: () => {}, dispose: () => {}},
        fontScale: 1,
        hasAdaptiveThemes: false,
        pixelRatio: 0,
        rtl: false,
        getTheme: () => Object.values(_REGISTRY.themes).at(0) ?? {},
        setTheme: () => {},
        /** 与真机语义对齐：更新注册表里的主题内容（当前选中主题的样式表会跟着重算）。 */
        updateTheme: (themeName: string, updater: (currentTheme: Record<string, unknown>) => Record<string, unknown>) => {
            _REGISTRY.themes[themeName] = updater(_REGISTRY.themes[themeName] ?? {});
        },
        setRootViewBackgroundColor: () => {},
        nativeSetRootViewBackgroundColor: () => {},
        createHybridStatusBar: () => ({}),
        createHybridNavigationBar: () => ({}),
        setAdaptiveThemes: () => {},
        setImmersiveMode: () => {},
        setImmersiveModeNative: () => {},
        insets: {top: 0, left: 0, right: 0, bottom: 0, ime: 0},
        screen: {width: 0, height: 0},
        breakpoint: undefined,
    };

    const firstTheme = () => Object.values(_REGISTRY.themes).at(0) ?? {};

    /** 官方 src/web/variants.ts 同款解析：variants 取选中项或缺省 default，compoundVariants 全条件命中后覆盖。 */
    const resolveVariants = (style: StyleWithVariants, selected: Record<string, unknown>): Record<string, unknown> => {
        const {variants, compoundVariants, ...base} = style;
        let merged: Record<string, unknown> = {...base};
        for (const [group, options] of Object.entries(variants ?? {})) {
            const option = options[selected[group] as string] ?? options.default;
            if (option != null) {
                merged = {...merged, ...option};
            }
        }
        for (const compound of compoundVariants ?? []) {
            const {styles: compoundStyles, ...conditions} = compound;
            const hit = Object.entries(conditions).every(([variant, value]) => String(selected[variant]) === String(value));
            if (hit) {
                merged = {...merged, ...(compoundStyles as Record<string, unknown>)};
            }
        }
        return merged;
    };

    /** 与官方 mocks 的差别在这里：懒解析 + variants 就地解析（官方在 create 时剥掉）。 */
    const makeStylesheet = (styles: unknown, selected: Record<string, unknown>): Record<string, unknown> => {
        const resolved = typeof styles === 'function' ? (styles as ThemeFn)(firstTheme(), miniRuntime) : styles as Record<string, unknown>;
        const stylesheet: Record<string, unknown> = {};
        for (const [name, style] of Object.entries(resolved)) {
            stylesheet[name] = typeof style === 'function'
                ? (...args: ReadonlyArray<unknown>) => resolveVariants((style as StyleFn)(...args), selected)
                : resolveVariants(style as StyleWithVariants, selected);
        }
        stylesheet.useVariants = (next: Record<string, unknown>) => makeStylesheet(styles, next);
        return stylesheet;
    };

    return {
        ColorScheme: {Light: 'light', Dark: 'dark', Unspecified: 'unspecified'},
        Orientation: {Portrait: 'portrait', Landscape: 'landscape'},
        StatusBarStyle: {Default: 'default', Light: 'light', Dark: 'dark'},
        IOSContentSizeCategory: {
            AccessibilityExtraExtraExtraLarge: 'accessibilityExtraExtraExtraLarge',
            AccessibilityExtraExtraLarge: 'accessibilityExtraExtraLarge',
            AccessibilityExtraLarge: 'accessibilityExtraLarge',
            AccessibilityLarge: 'accessibilityLarge',
            AccessibilityMedium: 'accessibilityMedium',
            ExtraExtraExtraLarge: 'xxxLarge',
            ExtraExtraLarge: 'xxLarge',
            ExtraLarge: 'xLarge',
            Large: 'Large',
            Medium: 'Medium',
            Small: 'Small',
            ExtraSmall: 'xSmall',
            Unspecified: 'unspecified',
        },
        AndroidContentSizeCategory: {Small: 'Small', Default: 'Default', Large: 'Large', ExtraLarge: 'ExtraLarge', Huge: 'Huge', ExtraHuge: 'ExtraHuge', ExtraExtraHuge: 'ExtraExtraHuge'},
        WebContentSizeCategory: {Unspecified: 'web-unspecified'},
        Hide: () => null,
        Display: () => null,
        ScopedTheme: () => null,
        withUnistyles: (Component: unknown, mapper?: (theme: unknown, rt: unknown) => Record<string, unknown>) =>
            ({uniProps, ...props}: Record<string, unknown>) => {
                const theme = firstTheme();
                const {key: mappingsKey, ...mappingsProps} = mapper?.(theme, miniRuntime) ?? {};
                const {key: uniPropsKey, ...unistyleProps} = (uniProps?.(theme, miniRuntime) ?? {}) as Record<string, unknown>;
                return React.createElement(Component as React.ComponentType, {
                    ...mappingsProps,
                    ...unistyleProps,
                    ...props,
                    ...(props.style ? {style: props.style} : {}),
                    ...(props.contentContainerStyle ? {contentContainerStyle: props.contentContainerStyle} : {}),
                    key: (uniPropsKey || mappingsKey) as string | undefined,
                });
            },
        mq: {
            only: {
                width: () => ({and: {height: () => ({})}}),
                height: () => ({and: {width: () => ({})}}),
            },
            width: () => ({and: {height: () => ({})}}),
            height: () => ({and: {width: () => ({})}}),
        },
        useUnistyles: () => ({theme: firstTheme(), rt: unistylesRuntime}),
        StyleSheet: {
            absoluteFillObject: {position: 'absolute', left: 0, right: 0, top: 0, bottom: 0},
            absoluteFill: {position: 'absolute', left: 0, right: 0, top: 0, bottom: 0},
            compose: (styles: unknown) => styles,
            flatten: (styles: unknown) => styles,
            create: (styles: unknown) => makeStylesheet(styles, {}),
            configure: (config: {breakpoints?: Record<string, unknown>; themes?: Record<string, Record<string, unknown>>}) => {
                if (config.breakpoints) {
                    _REGISTRY.breakpoints = config.breakpoints;
                }
                if (config.themes) {
                    _REGISTRY.themes = config.themes;
                }
            },
            jsMethods: {
                processColor: () => null,
                parseBoxShadowString: () => [],
            },
            hairlineWidth: 1,
            addChangeListener: () => () => {},
            init: () => {},
            name: 'StyleSheetMock',
            dispose: () => {},
            equals: () => false,
        },
        UnistylesRuntime: unistylesRuntime,
    };
});

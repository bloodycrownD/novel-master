/**
 * ui/stepper：步进器点按加减、边界钳制与按住连发（fake timers）。
 * paper Icon 经 UiHost（Provider + Portal.Host）渲染，主题取真实浅色 token。
 */
import React from 'react';
import {afterEach, describe, expect, it, jest} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {StyleSheet, Text} from 'react-native';
import {Stepper} from '@/ui/stepper/Stepper';
import {UiHost, treeText} from '../helpers/ui-test-utils';

jest.mock('@/ui/theme/ThemeContext', () => {
    const {Tokens} = jest.requireActual('@/ui/theme/tokens') as typeof import('@/ui/theme/tokens');
    return {useTheme: () => ({tokens: Tokens.forMode('light')})};
});

function renderStepper(value: number, onChange: (v: number) => void, min = 0, max = 1000): TestRenderer.ReactTestRenderer {
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
        renderer = TestRenderer.create(
            <UiHost>
                <Stepper value={value} onChange={onChange} min={min} max={max} testID="stepper" accessibilityLabel="头部数量" />
            </UiHost>,
        );
    });
    return renderer;
}

describe('Stepper', () => {
    afterEach(() => {
        jest.useRealTimers();
    });

    it('加减按钮带 -dec / -inc testID；点击加号 onChange(+1)', () => {
        const onChange = jest.fn();
        const renderer = renderStepper(0, onChange);
        expect(renderer.root.findAllByProps({testID: 'stepper-dec'}).length).toBeGreaterThan(0);
        const inc = renderer.root.findByProps({testID: 'stepper-inc'});
        act(() => {
            inc.props.onPressIn();
            inc.props.onPressOut();
        });
        expect(onChange).toHaveBeenCalledTimes(1);
        expect(onChange).toHaveBeenCalledWith(1);
    });

    it('点击减号 onChange(-1)；数字与朗读 label 都在', () => {
        const onChange = jest.fn();
        const renderer = renderStepper(10, onChange);
        const dec = renderer.root.findByProps({testID: 'stepper-dec'});
        expect(dec.props.accessibilityLabel).toBe('头部数量');
        act(() => {
            dec.props.onPressIn();
            dec.props.onPressOut();
        });
        expect(onChange).toHaveBeenCalledWith(9);
        expect(renderer.root.findByProps({testID: 'stepper'}).props.testID).toBe('stepper');
    });

    it('到边界不再变：min 处点减号、max 处点加号都不触发 onChange', () => {
        const onDec = jest.fn();
        const decRenderer = renderStepper(0, onDec);
        act(() => {
            decRenderer.root.findByProps({testID: 'stepper-dec'}).props.onPressIn();
            decRenderer.root.findByProps({testID: 'stepper-dec'}).props.onPressOut();
        });
        expect(onDec).not.toHaveBeenCalled();

        const onInc = jest.fn();
        const incRenderer = renderStepper(1000, onInc);
        act(() => {
            incRenderer.root.findByProps({testID: 'stepper-inc'}).props.onPressIn();
            incRenderer.root.findByProps({testID: 'stepper-inc'}).props.onPressOut();
        });
        expect(onInc).not.toHaveBeenCalled();
    });

    it('按住连发：按下先走一步，500ms 后开始每 80ms 一步，松手即停', () => {
        jest.useFakeTimers();
        const onChange = jest.fn();
        const renderer = renderStepper(0, onChange);
        const inc = renderer.root.findByProps({testID: 'stepper-inc'});
        act(() => {
            inc.props.onPressIn();
        });
        expect(onChange).toHaveBeenCalledTimes(1);
        act(() => {
            jest.advanceTimersByTime(500);
        });
        expect(onChange).toHaveBeenCalledTimes(2);
        act(() => {
            jest.advanceTimersByTime(80);
        });
        expect(onChange).toHaveBeenCalledTimes(3);
        act(() => {
            inc.props.onPressOut();
            jest.advanceTimersByTime(1000);
        });
        expect(onChange).toHaveBeenCalledTimes(3);
        expect(onChange).toHaveBeenLastCalledWith(3);
    });

    it('卸载清掉连发定时器：按住后直接 unmount 不再触发、不报错', () => {
        jest.useFakeTimers();
        const onChange = jest.fn();
        const renderer = renderStepper(0, onChange);
        const inc = renderer.root.findByProps({testID: 'stepper-inc'});
        act(() => {
            inc.props.onPressIn();
        });
        act(() => {
            renderer.unmount();
        });
        act(() => {
            jest.advanceTimersByTime(2000);
        });
        expect(onChange).toHaveBeenCalledTimes(1);
    });

    it('step 0.1 / decimals 1：0.8 点加号 onChange(0.9) 并显示「0.9」；max=2 到顶后再点不回调', () => {
        const onChange = jest.fn();
        let renderer!: TestRenderer.ReactTestRenderer;
        const render = (value: number) => (
            <UiHost>
                <Stepper value={value} onChange={onChange} min={0} max={2} step={0.1} decimals={1} testID="stepper" accessibilityLabel="温度" />
            </UiHost>
        );
        act(() => {
            renderer = TestRenderer.create(render(0.8));
        });
        act(() => {
            renderer.root.findByProps({testID: 'stepper-inc'}).props.onPressIn();
            renderer.root.findByProps({testID: 'stepper-inc'}).props.onPressOut();
        });
        expect(onChange).toHaveBeenCalledWith(0.9);
        act(() => {
            renderer.update(render(0.9));
        });
        expect(renderer.root.findAllByType(Text).map(n => treeText(n))).toContain('0.9');

        act(() => {
            renderer.update(render(2));
        });
        act(() => {
            renderer.root.findByProps({testID: 'stepper-inc'}).props.onPressIn();
            renderer.root.findByProps({testID: 'stepper-inc'}).props.onPressOut();
        });
        expect(onChange).toHaveBeenCalledTimes(1);
    });

    it('step 1024：16384 → 17408', () => {
        const onChange = jest.fn();
        let renderer!: TestRenderer.ReactTestRenderer;
        act(() => {
            renderer = TestRenderer.create(
                <UiHost>
                    <Stepper value={16384} onChange={onChange} min={1024} max={65536} step={1024} testID="stepper" accessibilityLabel="最大输出" />
                </UiHost>,
            );
        });
        act(() => {
            renderer.root.findByProps({testID: 'stepper-inc'}).props.onPressIn();
            renderer.root.findByProps({testID: 'stepper-inc'}).props.onPressOut();
        });
        expect(onChange).toHaveBeenCalledWith(17408);
    });

    it('unit 接在数字后：「16K」；decimals 2 显示「0.80」', () => {
        let renderer!: TestRenderer.ReactTestRenderer;
        act(() => {
            renderer = TestRenderer.create(
                <UiHost>
                    <Stepper value={16} onChange={jest.fn()} unit="K" testID="stepper" accessibilityLabel="a" />
                </UiHost>,
            );
        });
        expect(renderer.root.findAllByType(Text).map(n => treeText(n))).toContain('16K');
        act(() => {
            renderer = TestRenderer.create(
                <UiHost>
                    <Stepper value={0.8} onChange={jest.fn()} decimals={2} testID="stepper" accessibilityLabel="a" />
                </UiHost>,
            );
        });
        expect(renderer.root.findAllByType(Text).map(n => treeText(n))).toContain('0.80');
    });

    it('repeat=false：按住 2000ms 只走一步', () => {
        jest.useFakeTimers();
        const onChange = jest.fn();
        let renderer!: TestRenderer.ReactTestRenderer;
        act(() => {
            renderer = TestRenderer.create(
                <UiHost>
                    <Stepper value={1} onChange={onChange} repeat={false} testID="stepper" accessibilityLabel="a" />
                </UiHost>,
            );
        });
        const inc = renderer.root.findByProps({testID: 'stepper-inc'});
        act(() => {
            inc.props.onPressIn();
            jest.advanceTimersByTime(2000);
        });
        expect(onChange).toHaveBeenCalledTimes(1);
        expect(onChange).toHaveBeenCalledWith(2);
    });

    it('disabled：根 View pointerEvents none、opacity 0.45，按钮 onPressIn 不触发 onChange', () => {
        const onChange = jest.fn();
        let renderer!: TestRenderer.ReactTestRenderer;
        act(() => {
            renderer = TestRenderer.create(
                <UiHost>
                    <Stepper value={1} onChange={onChange} disabled testID="stepper" accessibilityLabel="a" />
                </UiHost>,
            );
        });
        // 同一个 testID 先命中 Stepper 组件实例，宿主 View 是最后一个。
        const root = renderer.root.findAll(n => n.props.testID === 'stepper').at(-1)!;
        expect(root.props.pointerEvents).toBe('none');
        expect(StyleSheet.flatten(root.props.style).opacity).toBe(0.45);
        act(() => {
            renderer.root.findByProps({testID: 'stepper-inc'}).props.onPressIn();
            jest.advanceTimersByTime(2000);
        });
        expect(onChange).not.toHaveBeenCalled();
    });
});

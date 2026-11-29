/**
 * lib/hooks/useBatchSelection：进出批量态、单选切换、全选/全不选。
 */
import React from 'react';
import {describe, expect, it} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {useBatchSelection} from '@/lib/hooks/use-batch-selection';
import {useBatchSelection as legacyUseBatchSelection} from '@/hooks/useBatchSelection';

type Selection = ReturnType<typeof useBatchSelection>;

function Probe({onSelection}: {onSelection: (s: Selection) => void}) {
    onSelection(useBatchSelection());
    return null;
}

function setup() {
    let current!: Selection;
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
        renderer = TestRenderer.create(<Probe onSelection={s => (current = s)} />);
    });
    return {get: () => current, rerender: () => act(() => renderer.update(<Probe onSelection={s => (current = s)} />))};
}

describe('useBatchSelection', () => {
    it('初始未进入批量态、没有选中项', () => {
        const {get} = setup();
        expect(get().active).toBe(false);
        expect(get().selectedCount).toBe(0);
    });

    it('enter 进入批量态并清空已选；toggle 来回切换', () => {
        const {get, rerender} = setup();
        act(() => {
            get().selectRange(['a']);
            get().enter();
        });
        rerender();
        expect(get().active).toBe(true);
        expect(get().selectedCount).toBe(0);

        act(() => {
            get().toggle('a');
        });
        rerender();
        expect(get().isSelected('a')).toBe(true);
        expect(get().selectedIds).toEqual(new Set(['a']));

        act(() => {
            get().toggle('b');
            get().toggle('a');
        });
        rerender();
        expect(get().selectedIds).toEqual(new Set(['b']));
        expect(get().selectedCount).toBe(1);
    });

    it('selectRange 全选，传空集合即全不选', () => {
        const {get, rerender} = setup();
        act(() => {
            get().selectRange(['a', 'b', 'c']);
        });
        rerender();
        expect(get().selectedCount).toBe(3);
        expect(get().isSelected('c')).toBe(true);

        act(() => {
            get().selectRange([]);
        });
        rerender();
        expect(get().selectedCount).toBe(0);
        expect(get().isSelected('a')).toBe(false);
    });

    it('exit 退出批量态并清空已选', () => {
        const {get, rerender} = setup();
        act(() => {
            get().enter();
            get().toggle('a');
            get().exit();
        });
        rerender();
        expect(get().active).toBe(false);
        expect(get().selectedIds.size).toBe(0);
    });

    it('老路径 hooks/useBatchSelection 是同一个实现的转出口', () => {
        expect(legacyUseBatchSelection).toBe(useBatchSelection);
    });
});

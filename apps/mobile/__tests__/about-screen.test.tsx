import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import {AboutScreen} from '@/screens/stack/AboutScreen';

const mockUpdates = {
    app: {version: '0.0.0-test', links: {repo: 'https://repo', releases: 'https://releases', license: 'https://license'}},
    readAboutState: jest.fn(async () => ({autoCheck: true, lastStatus: undefined, lastRemote: undefined})),
    setAutoCheck: jest.fn(async () => ({ok: true, value: undefined})),
    check: {check: jest.fn()},
    persistFailed: jest.fn(async () => undefined),
    persistResult: jest.fn(async () => undefined),
    dismiss: jest.fn(async () => undefined),
};

jest.mock('@/lib/service/services', () => ({
    Services: {get: () => ({updates: mockUpdates})},
}));

jest.mock('@/ui/theme/ThemeContext', () => ({
    useTheme: () => ({
        tokens: {
            background: '#fff',
            text: '#000',
            textSecondary: '#666',
            surfaceElevated: '#f5f5f5',
            borderLight: '#eee',
        },
    }),
}))

jest.mock('@/theme/ThemeProvider', () => ({
    useTheme: () => ({
        tokens: {
            background: '#fff',
            text: '#000',
            textSecondary: '#666',
            surfaceElevated: '#f5f5f5',
            borderLight: '#eee',
        },
    }),
}));

jest.mock('@/shell/providers/ToastHost', () => ({
    useToast: () => ({showToast: jest.fn()}),
}));

describe('AboutScreen', () => {
    it('renders version text', async () => {
        let tree!: TestRenderer.ReactTestRenderer;
        await act(async () => {
            tree = TestRenderer.create(<AboutScreen />);
        });
        const json = JSON.stringify(tree!.toJSON());
        expect(json).toMatch(/版本/);
        expect(json).toMatch(/Novel Master/);
    });
});

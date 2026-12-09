/**
 * 按协议列出采样参数的开关行与步进行（openai / anthropic / gemini），不带分组卡片。
 * 步进器上显示的是「与协议默认值合并后」的值；开关关闭时步进器禁用。拨一次就把拨到的值作为显式值写进该协议的参数对象并落盘；
 * 打开开关时（该协议还没有已保存参数）把协议默认值整体写成显式值，关闭开关则关掉自定义采样。
 */
import React from 'react';
import {type LlmProtocolKind} from '@novel-master/core/driver/llm-protocol';
import {ANTHROPIC_SAMPLING_DEFAULTS, GEMINI_SAMPLING_DEFAULTS, OPENAI_SAMPLING_DEFAULTS, ProtocolSamplingDefaults, type ModelSamplingParams} from '@novel-master/core/model/provider';
import type {Result} from '@novel-master/core/common';
import {PreferenceStepperRow} from '@/ui/preference-row/PreferenceStepperRow';
import {PreferenceSwitchRow} from '@/ui/preference-row/PreferenceSwitchRow';
import {coreT} from '@/lib/utils/i18n/core';

const TEMPERATURE = {min: 0, max: 2, step: 0.1, decimals: 1};
const TOP_P = {min: 0, max: 1, step: 0.05, decimals: 2};
const MAX_OUTPUT = {min: 1024, max: 65536, step: 1024};
/** Top K：core 只校验正整数（model-sampling-params.schema.ts），没有上限，界面取 4096。 */
const TOP_K = {min: 1, max: 4096};

type Props = {
    protocol: LlmProtocolKind;
    /** 自定义采样是否已打开；关闭时步进器只展示协议默认值。 */
    enabled: boolean;
    /** 已保存的显式参数；没开采样时为 undefined，步进器显示协议默认值。 */
    params: ModelSamplingParams | undefined;
    /** 落盘出口：收到「由上一份参数算出下一份」的函数，返回 undefined 表示关掉自定义采样。 */
    onCommit: (apply: (prev: ModelSamplingParams | undefined) => ModelSamplingParams | undefined) => Promise<Result<void, Error>>;
};

export function SamplingForm({protocol, enabled, params, onCommit}: Props) {
    const effective = ProtocolSamplingDefaults.mergeSamplingWithDefaults(protocol, params);
    const defaults = ProtocolSamplingDefaults.mergeSamplingWithDefaults(protocol, undefined);
    const customLabel = coreT({key: "ui.sampling.custom_enabled"});
    const temperatureLabel = coreT({key: "ui.sampling.temperature_label"});
    const maxOutputLabel = coreT({key: "ui.sampling.max_output_label"});
    const toggle = <PreferenceSwitchRow testID="model-sampling-custom-enabled" accessibilityLabel={customLabel} title={customLabel} preference={{mode: 'commit', value: enabled, onCommit: next => onCommit(next ? (prev => (prev?.protocol === protocol ? prev : defaults)) : () => undefined)}} />;
    const stepper = (testID: string, label: string, range: typeof TEMPERATURE | typeof MAX_OUTPUT | typeof TOP_K, value: number | undefined, write: (next: number) => Record<string, number>) => (
        <PreferenceStepperRow
            testID={testID}
            accessibilityLabel={label}
            title={label}
            {...range}
            disabled={!enabled}
            preference={{
                mode: 'commit',
                value: value ?? range.min,
                // 以该协议已保存的参数（prev 的本协议分支）为底并上拨动的字段，返回值只带这一个协议；protocol 是变量，判别联合只能经 unknown 转一次。
                onCommit: next =>
                    onCommit(prev => {
                        const saved = prev?.protocol === protocol ? ((prev as unknown as Record<string, number>)[protocol] ?? {}) : {};
                        return {protocol, [protocol]: {...saved, ...write(next)}} as unknown as ModelSamplingParams;
                    }),
            }}
        />
    );

    if (protocol === 'openai') {
        const openai = effective.protocol === 'openai' ? effective.openai : OPENAI_SAMPLING_DEFAULTS;
        return (
            <>
                {toggle}
                {stepper('model-sampling-temperature', temperatureLabel, TEMPERATURE, openai.temperature, next => ({temperature: next}))}
                {stepper('model-sampling-top-p', 'Top P', TOP_P, openai.top_p, next => ({top_p: next}))}
                {stepper('model-sampling-max-output', maxOutputLabel, MAX_OUTPUT, openai.max_tokens, next => ({max_tokens: next}))}
            </>
        );
    }
    if (protocol === 'anthropic') {
        const anthropic = effective.protocol === 'anthropic' ? effective.anthropic : ANTHROPIC_SAMPLING_DEFAULTS;
        return (
            <>
                {toggle}
                {stepper('model-sampling-temperature', temperatureLabel, TEMPERATURE, anthropic.temperature, next => ({temperature: next}))}
                {stepper('model-sampling-top-p', 'Top P', TOP_P, anthropic.top_p, next => ({top_p: next}))}
                {stepper('model-sampling-top-k', 'Top K', TOP_K, anthropic.top_k, next => ({top_k: next}))}
                {stepper('model-sampling-max-output', maxOutputLabel, MAX_OUTPUT, anthropic.max_tokens, next => ({max_tokens: next}))}
            </>
        );
    }
    const gemini = effective.protocol === 'gemini' ? effective.gemini : GEMINI_SAMPLING_DEFAULTS;
    return (
        <>
            {toggle}
            {stepper('model-sampling-temperature', temperatureLabel, TEMPERATURE, gemini.temperature, next => ({temperature: next}))}
            {stepper('model-sampling-top-p', 'Top P', TOP_P, gemini.topP, next => ({topP: next}))}
            {stepper('model-sampling-top-k', 'Top K', TOP_K, gemini.topK, next => ({topK: next}))}
            {stepper('model-sampling-max-output', maxOutputLabel, MAX_OUTPUT, gemini.maxOutputTokens, next => ({maxOutputTokens: next}))}
        </>
    );
}

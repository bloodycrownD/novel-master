/**
 * Rollback plain-text body (legacy RN chat + VFS `rn` preview engine).
 * Primary paths use WebView + prepareTranscriptRichHtml; this component shows source as-is.
 */
import React from 'react';
import {StyleSheet, Text, View} from 'react-native';
import type {ThemeTokens} from '@/ui/theme/tokens';
import {RichContentLimits} from '@/lib/logic/rich-content/rich-content-limits';
import {coreT} from '@/i18n/core';

interface RichContentBodyProps {
    content: string;
    tokens: ThemeTokens;
    /** Plain-text color (default tokens.text). */
    fallbackTextColor?: string;
}

function RichContentBodyInner({
    content,
    tokens,
    fallbackTextColor,
}: RichContentBodyProps) {
    const overLimit = RichContentLimits.isOverLimit(content);
    const plainColor = fallbackTextColor ?? tokens.text;

    return (
        <View>
            <Text style={[styles.plainText, {color: plainColor}]}>{content}</Text>
            {overLimit ? (
                <Text style={[styles.hint, {color: tokens.textSecondary}]}>
                    {coreT({key: "ui.rich_document.over_limit_hint"})}
                </Text>
            ) : null}
        </View>
    );
}

export const RichContentBody = React.memo(RichContentBodyInner);

const styles = StyleSheet.create({
    plainText: {fontSize: 15, lineHeight: 22},
    hint: {fontSize: 12, marginTop: 6},
});

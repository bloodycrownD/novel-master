/**
 * Rollback plain-text body (legacy RN chat + VFS `rn` preview engine).
 * Primary paths use WebView + prepareTranscriptRichHtml; this component shows source as-is.
 * 正文色默认走 unistyles 主题；fallbackTextColor 传入时仍以调用方色值覆盖。
 */
import React from 'react';
import {Text, View} from 'react-native';
import {richContentBodyStyles as styles} from '@/styles/ui/rich-content/RichContentBody.styles';
import {RichContentLimits} from '@/lib/logic/rich-content/rich-content-limits';
import {coreT} from '@/lib/infra/i18n/core';

interface RichContentBodyProps {
    content: string;
    /** Plain-text color（传入时覆盖默认的主题 text）。 */
    fallbackTextColor?: string;
}

function RichContentBodyInner({
    content,
    fallbackTextColor,
}: RichContentBodyProps) {
    const overLimit = RichContentLimits.isOverLimit(content);

    return (
        <View>
            <Text style={fallbackTextColor != null ? [styles.plainText, {color: fallbackTextColor}] : styles.plainText}>{content}</Text>
            {overLimit ? (
                <Text style={styles.hint}>
                    {coreT({key: "ui.rich_document.over_limit_hint"})}
                </Text>
            ) : null}
        </View>
    );
}

export const RichContentBody = React.memo(RichContentBodyInner);

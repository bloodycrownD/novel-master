import React, {useState, type ReactNode} from 'react';
import {Image, StyleSheet, View, type ImageSourcePropType} from 'react-native';
import {useTheme} from '@/ui/theme/ThemeContext';

type Props = {
    /** 不传、或图片加载失败时显示 fallback。 */
    source?: ImageSourcePropType;
    size?: number;
    fallback?: ReactNode;
    testID?: string;
};

function sourceKey(source: ImageSourcePropType): string {
    return typeof source === 'object' && source != null && 'uri' in source
        ? String(source.uri)
        : String(source);
}

export function Avatar({source, size = 40, fallback, testID}: Props) {
    const {tokens} = useTheme();
    // 只记住失败的那个来源：换一张图（uri 变了）要重新尝试加载，不能一直停在兜底。
    const [failedKey, setFailedKey] = useState<string | null>(null);
    const showImage = source != null && failedKey !== sourceKey(source);

    return (
        <View
            style={[
                styles.box,
                {
                    width: size,
                    height: size,
                    borderRadius: size / 4,
                    backgroundColor: tokens.surfaceVariant,
                },
            ]}
            testID={testID}
        >
            {showImage ? (
                <Image
                    source={source}
                    style={styles.fill}
                    onError={() => setFailedKey(sourceKey(source!))}
                />
            ) : (
                fallback
            )}
        </View>
    );
}

const styles = StyleSheet.create({
    box: {
        alignItems: 'center',
        justifyContent: 'center',
        overflow: 'hidden',
    },
    fill: {
        width: '100%',
        height: '100%',
    },
});

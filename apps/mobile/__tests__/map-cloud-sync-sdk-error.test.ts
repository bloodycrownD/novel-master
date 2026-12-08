import {AppError} from '@novel-master/core/common';
import {CloudSyncSdkErrorMapper} from '@/lib/logic/cloud-sync/map-cloud-sync-sdk-error';

type MappingCase = {
    name: string;
    error: unknown;
    key: AppError['key'];
    message: string;
    messageKey: string;
    messageNotContains?: string;
};

const cases: MappingCase[] = [
    {
        name: 'InvalidAccessKeyId → AUTH',
        error: {
            name: 'InvalidAccessKeyId',
            message:
                'The AWS Access Key Id you provided does not exist in our records.',
        },
        key: 'CLOUD_SYNC_AUTH',
        message: '云存储凭据无效或权限不足',
        messageKey: 'error.cloud_sync.auth_failed',
    },
    {
        name: 'NoSuchBucket → 桶文案',
        error: {
            name: 'NoSuchBucket',
            message: 'The specified bucket does not exist',
        },
        key: 'CLOUD_SYNC_NETWORK',
        message: '无法访问该存储桶，请检查 Bucket 名称',
        messageKey: 'error.cloud_sync.bucket_unreachable',
    },
    {
        name: 'timeout → 网络文案',
        error: new Error('Connection timeout while contacting endpoint'),
        key: 'CLOUD_SYNC_NETWORK',
        message: '无法连接云存储，请检查网络与 Endpoint',
        messageKey: 'error.cloud_sync.connection_failed',
    },
    {
        name: 'Deserialization error → 兜底不含 Deserialization',
        error: new Error('Deserialization error: Unable to parse response body'),
        key: 'CLOUD_SYNC_NETWORK',
        message: '云存储连接失败，请检查网络与配置',
        messageKey: 'error.cloud_sync.connection_failed_fallback',
        messageNotContains: 'Deserialization',
    },
    {
        name: 'DOMParser message → 兜底',
        error: new Error("Property 'DOMParser' doesn't exist"),
        key: 'CLOUD_SYNC_NETWORK',
        message: '云存储连接失败，请检查网络与配置',
        messageKey: 'error.cloud_sync.connection_failed_fallback',
    },
    {
        name: 'SecondLevelDomainForbidden → Path style 提示（非凭据）',
        error: {
            name: 'SecondLevelDomainForbidden',
            message: 'Please use virtual hosted style to access.',
            $metadata: {httpStatusCode: 403},
        },
        key: 'CLOUD_SYNC_NETWORK',
        message:
            '阿里云 OSS 请关闭 Path style；Endpoint 建议使用 https://oss-cn-xxx.aliyuncs.com',
        messageKey: 'error.cloud_sync.path_style_forbidden',
        messageNotContains: '凭据',
    },
];

describe.each(cases)(
    'mapCloudSyncSdkError',
    ({name, error, key, message, messageKey, messageNotContains}) => {
        it(name, () => {
            const result = CloudSyncSdkErrorMapper.map(error);

            expect(result).toBeInstanceOf(AppError);
            expect(result.key).toBe(key);
            expect(result.message).toBe(message);
            expect(result.messageKey).toBe(messageKey);
            if (messageNotContains) {
                expect(result.message).not.toContain(messageNotContains);
            }
        });
    },
);

describe('mapCloudSyncSdkError「未配置」判定', () => {
    it('文案含「请先配置云存储」但 cause 链上没有 NOT_CONFIGURED 的凭据错误 → 按错误名归 AUTH', () => {
        const result = CloudSyncSdkErrorMapper.map({name: 'CredentialsProviderError', message: '请先配置云存储'});

        expect(result.key).toBe('CLOUD_SYNC_AUTH');
        expect(result.messageKey).toBe('error.cloud_sync.auth_failed');
    });

    it('外层包了一层、cause 里才是 CLOUD_SYNC_NOT_CONFIGURED → 归一为 NOT_CONFIGURED', () => {
        const wrapped = new Error('wrapped', {cause: new AppError('CLOUD_SYNC_NOT_CONFIGURED')});
        const result = CloudSyncSdkErrorMapper.map(wrapped);

        expect(result.key).toBe('CLOUD_SYNC_NOT_CONFIGURED');
        expect(result.messageKey).toBe('error.cloud_sync.not_configured');
        expect(result.cause).toBe(wrapped);
    });
});

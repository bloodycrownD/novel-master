/**
 * RN 兼容 FetchHttpHandler：物化响应体为 Blob/ReadableStream + sdkStreamMixin。
 *
 * @module lib/infra/aws/aws-rn-fetch-handler
 */
import {FetchHttpHandler} from '@smithy/fetch-http-handler';
import {AwsRnStreamCollector} from './aws-rn-stream-collector';

export class RnFetchHttpHandler extends FetchHttpHandler {
    async handle(...args: Parameters<FetchHttpHandler['handle']>): ReturnType<FetchHttpHandler['handle']> {
        const result = await super.handle(...args);
        const response = result?.response;
        if (response?.body != null) {
            const bytes = await AwsRnStreamCollector.collectResponseBytes(response.body);
            response.body = AwsRnStreamCollector.toSdkResponseBody(bytes);
        }
        return result;
    }
}

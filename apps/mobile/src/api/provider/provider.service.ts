/**
 * 服务商在手机端的服务：直接实现核心包的服务商端口并薄转发。
 * 核心包没有发服务商相关的事件，所以这里没有「清单可能变了」的通知。
 *
 * @module api/provider/provider.service
 */
import type {AppError, Result} from '@novel-master/core/common';
import type {LlmProvider} from '@novel-master/core/model/provider';
import type {CreateProviderInput, EditProviderPatch, ProviderListItem} from '@novel-master/core/service/provider';
import {CoreServices} from '@novel-master/core/registry';
import type {ProviderService as CoreProviderPort} from '@novel-master/core/service/provider';

export class ProviderService implements CoreProviderPort {
    private get providerCoreService(): CoreProviderPort {
        return CoreServices.get('providerService');
    }

    queryAll(): Promise<Result<ProviderListItem[], AppError>> {
        return this.providerCoreService.queryAll();
    }

    queryById(id: string): Promise<Result<LlmProvider, AppError>> {
        return this.providerCoreService.queryById(id);
    }

    insert(input: CreateProviderInput): Promise<Result<LlmProvider, AppError>> {
        return this.providerCoreService.insert(input);
    }

    update(patch: EditProviderPatch): Promise<Result<number, AppError>> {
        return this.providerCoreService.update(patch);
    }

    deleteById(id: string): Promise<Result<void, AppError>> {
        return this.providerCoreService.deleteById(id);
    }

    /** 读这个服务商已保存的密钥明文；没保存返回 null。 */
    queryApiKeyByProviderId(id: string): Promise<Result<string | null, AppError>> {
        return this.providerCoreService.queryApiKeyByProviderId(id);
    }
}

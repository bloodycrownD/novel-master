/**
 * 从服务商那边拉取到的一个模型。
 *
 * @module api/model/provider/fetched-model
 */

export interface FetchedModel {
    readonly vendorModelId: string;
    readonly displayName: string | null;
}

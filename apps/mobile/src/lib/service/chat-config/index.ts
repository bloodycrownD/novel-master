/**
 * chat-config 域出口（spec service-composition §2.1）：只 re-export 端口类型，
 * 不转出任何实现值——服务实例经登记表 Container.get('chatConfig') 取。
 */
export type {ChatConfigService, ChatPreferencesHandle, CompactionConditionsHandle} from './port/chat-config.port';

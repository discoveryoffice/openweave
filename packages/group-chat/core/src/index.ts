/**
 * Host group-chat service entry point. Importing this module registers the
 * `groupChat` service definition on the Cordis context through declaration
 * merging and exposes the service class.
 * @module @deepseek-ai/dsh-group-chat-core
 */

export { GroupChatService, default } from './service.ts'
export type {
  BotReplyOptions, CreateRoomInput, PostMessageInput, RegisterBotInput,
  SetInvocationStatusInput, UpsertMemberInput,
} from './service.ts'
export { groupChatProjectionDefinition } from './projection.ts'
export { DEFAULT_GROUP_CHAT_CONFIG } from './types.ts'
export type { GroupChatConfig } from './types.ts'
import './events.ts'

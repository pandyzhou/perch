// The shapes of the chat engine's API (`/api/chat/...`) as the chat page reads them: the conversation, its messages with their
// versions, the list, the model's abilities. They are defined once, with the runner that makes the requests (lib/chat/types.ts),
// and re-exported here so that pages find them with the other API shapes. What only the page adds is below.
export type {
  AssistantMessage,
  ChatCaps,
  ChatImage,
  ChatMessage,
  ChatPreset,
  ChatVariant,
  Conversation,
  ConversationList,
  ConversationPatch,
  ConversationSummary,
  UserMessage,
  VariantStatus,
} from '../../lib/chat/types';

/** The `chat` event of the event stream: a conversation changed, or was deleted (static/pagegen.js: onChat). */
export interface ChatEvent {
  id?: string;
  deleted?: boolean;
}

import { z } from "zod";
import { aiAccountSchema, aiProviderSchema, planStatusSchema } from "./ai";
import {
  activityEntrySchema,
  agentFolderSchema,
  agentTemplateSchema,
  botSchema,
  botStateSchema,
  cardSchema,
  connectionSchema,
  directorLogEntrySchema,
  directorSettingsSchema,
  directorStatusSchema,
  fileEntrySchema,
  projectSchema,
  messageSchema,
  noteSchema,
  routineSchema,
  ruleSchema,
  usageRowSchema,
  workItemSchema,
  workspaceSchema,
} from "./model";

const removed = <T extends string>(type: T) => z.object({ type: z.literal(type), id: z.string() });

export const opsEventSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("workspace"), workspace: workspaceSchema }),
  z.object({ type: z.literal("bot_upsert"), bot: botSchema }),
  z.object({
    type: z.literal("bot_state"),
    botId: z.string(),
    state: botStateSchema,
    currentAction: z.string().nullable(),
  }),
  z.object({ type: z.literal("project_upsert"), project: projectSchema }),
  z.object({ type: z.literal("agent_folder_upsert"), folder: agentFolderSchema }),
  removed("agent_folder_removed"),
  z.object({ type: z.literal("template_upsert"), template: agentTemplateSchema }),
  z.object({ type: z.literal("work_item_upsert"), item: workItemSchema }),
  z.object({ type: z.literal("routine_upsert"), routine: routineSchema }),
  removed("routine_removed"),
  z.object({ type: z.literal("card_upsert"), card: cardSchema }),
  z.object({ type: z.literal("rule_upsert"), rule: ruleSchema }),
  removed("rule_removed"),
  z.object({ type: z.literal("message_upsert"), message: messageSchema }),
  z.object({ type: z.literal("text_delta"), messageId: z.string(), text: z.string() }),
  z.object({ type: z.literal("thread_cleared"), threadId: z.string() }),
  /** Entries of a conversation or a record, up to and including one, are only in the server's archive now. */
  z.object({ type: z.literal("trimmed"), list: z.string(), upTo: z.string(), count: z.number() }),
  /** Deleted for good, with their sub-chats. */
  z.object({ type: z.literal("bot_removed"), botIds: z.array(z.string()) }),
  z.object({ type: z.literal("project_removed"), projectId: z.string(), botIds: z.array(z.string()) }),
  z.object({ type: z.literal("note_upsert"), note: noteSchema }),
  removed("note_removed"),
  z.object({ type: z.literal("file_upsert"), file: fileEntrySchema }),
  removed("file_removed"),
  z.object({ type: z.literal("connection_upsert"), connection: connectionSchema }),
  removed("connection_removed"),
  z.object({ type: z.literal("claude_models"), models: z.array(z.string()) }),
  z.object({ type: z.literal("ai_provider_upsert"), provider: aiProviderSchema }),
  removed("ai_provider_removed"),
  /** The whole list, because its order counts. */
  z.object({ type: z.literal("ai_accounts"), accounts: z.array(aiAccountSchema) }),
  z.object({ type: z.literal("plan_status"), plan: planStatusSchema.nullable() }),
  z.object({ type: z.literal("usage_upsert"), row: usageRowSchema }),
  z.object({ type: z.literal("activity"), entry: activityEntrySchema }),
  z.object({ type: z.literal("director_log"), entry: directorLogEntrySchema }),
  z.object({ type: z.literal("director_settings"), settings: directorSettingsSchema }),
  z.object({ type: z.literal("director_status"), status: directorStatusSchema }),
]);
export type OpsEvent = z.infer<typeof opsEventSchema>;

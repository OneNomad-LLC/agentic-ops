import { z } from "zod";
import {
  agentSchema,
  agentStateSchema,
  businessSchema,
  cardSchema,
  directorLogEntrySchema,
  directorSettingsSchema,
  directorStatusSchema,
  messageSchema,
  teamSchema,
  workItemSchema,
} from "./model";

export const opsEventSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("agent_upsert"), agent: agentSchema }),
  z.object({
    type: z.literal("agent_state"),
    agentId: z.string(),
    state: agentStateSchema,
    currentAction: z.string().nullable(),
  }),
  z.object({ type: z.literal("business_upsert"), business: businessSchema }),
  z.object({ type: z.literal("team_upsert"), team: teamSchema }),
  z.object({ type: z.literal("work_item_upsert"), item: workItemSchema }),
  z.object({ type: z.literal("card_upsert"), card: cardSchema }),
  z.object({ type: z.literal("message_upsert"), message: messageSchema }),
  z.object({ type: z.literal("text_delta"), messageId: z.string(), text: z.string() }),
  z.object({ type: z.literal("director_log"), entry: directorLogEntrySchema }),
  z.object({ type: z.literal("director_settings"), settings: directorSettingsSchema }),
  z.object({ type: z.literal("director_status"), status: directorStatusSchema }),
  z.object({ type: z.literal("learning_removed"), learningId: z.string() }),
  z.object({ type: z.literal("thread_cleared"), threadId: z.string() }),
]);
export type OpsEvent = z.infer<typeof opsEventSchema>;
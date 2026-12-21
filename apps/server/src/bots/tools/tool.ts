import type { Bot, ToolCall } from "@agentic-ops/shared";
import type { z } from "zod";

export type ToolContent = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };

/** How a call looks in the owner's view of the conversation. */
export type ToolView = Pick<ToolCall, "name" | "summary"> & { input?: string };

export interface BotTool<Shape extends z.ZodRawShape = z.ZodRawShape> {
  name: string;
  description: string;
  input: Shape;
  /** It only looks, so a model may make several of these calls at once. */
  readOnly?: boolean;
  view(input: z.infer<z.ZodObject<Shape>>): ToolView;
  run(bot: Bot, input: z.infer<z.ZodObject<Shape>>, signal: AbortSignal): Promise<string | ToolContent[]> | string | ToolContent[];
}

/** Something the bot can put right, worded for the bot. */
export class ToolError extends Error {}

export const defineTool = <Shape extends z.ZodRawShape>(tool: BotTool<Shape>) => tool as unknown as BotTool;

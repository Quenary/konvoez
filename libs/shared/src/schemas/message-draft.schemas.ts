import * as z from 'zod';
import { SCHEMA_ERROR } from './base.schemas';
import { messageOptionalContentSchema } from './fields.schemas';
import { isExactlyOneChatTarget } from '../text-room';

const nullableInt = z.number().int().positive().nullish();

const chatTarget = {
  roomId: nullableInt,
  recipientId: nullableInt,
};

export const messageDraftSchema = z
  .object({
    ...chatTarget,
    content: messageOptionalContentSchema.nullable(),
    updatedAt: z.coerce.date().nullable(),
  })
  .refine(isExactlyOneChatTarget, { error: SCHEMA_ERROR.INVALID_CHAT_TARGET });

export const messageDraftListSchema = z.array(messageDraftSchema);

export const messageDraftUpsertSchema = z
  .object({
    ...chatTarget,
    content: messageOptionalContentSchema,
    baseUpdatedAt: z.coerce.date().nullable(),
  })
  .refine(isExactlyOneChatTarget, { error: SCHEMA_ERROR.INVALID_CHAT_TARGET });

export type IMessageDraft = z.infer<typeof messageDraftSchema>;
export type IMessageDraftUpsert = z.infer<typeof messageDraftUpsertSchema>;

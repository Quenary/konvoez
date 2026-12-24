import * as z from 'zod';
import { SCHEMA_ERROR } from './base.schemas';
import { isExactlyOneChatTarget } from '../chat';

const nullableInt = z.number().int().positive().nullish();

export const unreadChatMarkSchema = z
  .object({
    roomId: nullableInt,
    recipientId: nullableInt,
  })
  .refine(isExactlyOneChatTarget, { error: SCHEMA_ERROR.INVALID_CHAT_TARGET });
export type IUnreadChatMark = z.infer<typeof unreadChatMarkSchema>;

export const unreadChatMarkListSchema = z.array(unreadChatMarkSchema);
export type IUnreadChatMarkList = z.infer<typeof unreadChatMarkListSchema>;

export const unreadChatMarksChangedSchema = unreadChatMarkListSchema;
export type IUnreadChatMarksChanged = z.infer<
  typeof unreadChatMarksChangedSchema
>;

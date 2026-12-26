import * as z from 'zod';

export const pinChatSchema = z.object({
  chatUserId: z.number().int().positive(),
});
export type IPinChat = z.infer<typeof pinChatSchema>;

export const pinnedChatsReorderSchema = z.object({
  chatUserIds: z
    .array(z.number().int().positive())
    .min(1)
    .refine((ids) => new Set(ids).size === ids.length, {
      message: 'Chat user IDs must be unique',
    }),
});
export type IPinnedChatsReorder = z.infer<typeof pinnedChatsReorderSchema>;

export const pinnedChatsChangedSchema = z.array(z.number().int().positive());
export type IPinnedChatsChanged = z.infer<typeof pinnedChatsChangedSchema>;

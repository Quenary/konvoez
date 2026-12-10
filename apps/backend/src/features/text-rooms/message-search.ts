import { EntityManager, type RawQueryFragment } from '@mikro-orm/core';
import type { SqlEntityManager } from '@mikro-orm/sql';
import { MessageSearchTokenEntity } from './text-rooms.entity';

/**
 * Ids of messages that contain every trigram hash.
 * A `searchTokens` condition per trigram is a separate to-many join, and
 * those joins multiply token rows before the hash predicate is applied.
 */
export function messagesMatchingEveryToken(
  em: EntityManager,
  hashes: readonly string[],
): RawQueryFragment {
  return (em as unknown as SqlEntityManager)
    .createQueryBuilder(MessageSearchTokenEntity, 't')
    .select('t.message')
    .where({ tokenHash: { $in: [...hashes] } })
    .groupBy('t.message')
    .having('count(distinct t.token_hash) = ?', [hashes.length])
    .toRaw();
}

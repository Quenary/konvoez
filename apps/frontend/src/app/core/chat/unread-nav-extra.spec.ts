import { describe, expect, it } from 'vitest';
import { markedNavExtra } from './unread-nav-extra';

describe('markedNavExtra', () => {
  it.each<{
    markedIds: Set<number>;
    counts: Record<number, number>;
    visibleIds: Set<number> | undefined;
    extra: number;
  }>([
    {
      markedIds: new Set([4]),
      counts: {},
      visibleIds: undefined,
      extra: 1,
    },
    {
      markedIds: new Set([4]),
      counts: { 4: 2 },
      visibleIds: undefined,
      extra: 0,
    },
    {
      markedIds: new Set([3, 9]),
      counts: {},
      visibleIds: new Set([3]),
      extra: 1,
    },
    {
      markedIds: new Set([3]),
      counts: {},
      visibleIds: new Set<number>(),
      extra: 0,
    },
  ])(
    'adds $extra for marks $markedIds',
    ({ markedIds, counts, visibleIds, extra }) => {
      expect(markedNavExtra(markedIds, counts, visibleIds)).toBe(extra);
    },
  );
});

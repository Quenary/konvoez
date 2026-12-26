import { describe, expect, it } from 'vitest';
import { routerPath } from './router-path.function';

describe('routerPath', () => {
  it.each([
    { url: '/direct/4', path: '/direct/4' },
    { url: '/chat/1?message=9', path: '/chat/1' },
    { url: '/direct/4#bottom', path: '/direct/4' },
    { url: '/chat/1?latest=true#x', path: '/chat/1' },
  ])('strips query and hash from $url', ({ url, path }) => {
    expect(routerPath(url)).toBe(path);
  });
});

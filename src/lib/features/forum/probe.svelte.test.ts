import { expect, test } from 'vitest';
import { resolve } from '$app/paths';

test('probe resolve', () => {
  const href = resolve('/(app)/direct/[roomId]', {
    roomId: encodeURIComponent('!e:example.org'),
  });
  console.log('RESOLVED', href);
  expect(typeof href).toBe('string');
});

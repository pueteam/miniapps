import { expect, test } from 'vitest';
import { recommendShuffle } from './shuffle';

test('uses initial partitions and labels the 20 wave warning without changing the recommendation', () => {
  expect(recommendShuffle(65536, 128, 16)).toEqual({ partitions: 512, slots: 16, warn: true });
  expect(recommendShuffle(65536, 128, 32)?.warn).toBe(false);
  expect(recommendShuffle(undefined, 128, 16)).toBeUndefined();
});

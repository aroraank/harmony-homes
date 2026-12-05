import { describe, expect, it } from 'vitest';
import { rotationOrder } from './adRotation';

const ids = (l: { id: string }[]) => l.map((a) => a.id).join('');

describe('rotationOrder', () => {
  it('is empty without ads', () => expect(rotationOrder([])).toEqual([]));
  it('keeps one turn each at normal frequency', () =>
    expect(ids(rotationOrder([{ id: 'a', weight: 1 }, { id: 'b', weight: 1 }]))).toBe('ab'));
  it('gives heavier ads more turns, spread across the round', () =>
    expect(ids(rotationOrder([{ id: 'a', weight: 3 }, { id: 'b', weight: 1 }, { id: 'c', weight: 2 }]))).toBe('abcaca'));
});

import { goodsText, periodOfSlot, slotSuits } from './board-cards.rules';

describe('Planning Board cards (3 Dec 2026)', () => {
  it('divides morning and afternoon at 12 noon, by when the slot starts', () => {
    expect([540, 660, 719, 720, 840].map(periodOfSlot)).toEqual(['MORNING', 'MORNING', 'MORNING', 'AFTERNOON', 'AFTERNOON']);
    expect(slotSuits(660, 'MORNING')).toBe(true);
    expect(slotSuits(780, 'MORNING')).toBe(false);
    expect(slotSuits(780, null)).toBe(true);
  });

  it('names packages once and the items outside them', () => {
    const items = [
      { itemCode: 'UF-1', qty: '1', packageCode: 'CLEAN+@2Y@ALL-IN' },
      { itemCode: 'UF-2', qty: '2', packageCode: 'CLEAN+@2Y@ALL-IN' },
      { itemCode: 'FILTER-A', qty: '3.0000', packageCode: null },
    ];
    expect(goodsText(items)).toBe('CLEAN+@2Y@ALL-IN · FILTER-A ×3');
    expect(goodsText(items, new Map([['CLEAN+@2Y@ALL-IN', 2]]))).toBe('CLEAN+@2Y@ALL-IN ×2 · FILTER-A ×3');
  });
});

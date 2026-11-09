import { describe, expect, it } from 'vitest';

import {
  type Merge,
  mergeIdForChildRoom,
  MergedRoomsStore,
  parseMerges,
} from './merged-rooms.svelte';

const ROOM_A = '!a:example.org';
const ROOM_B = '!b:example.org';
const ROOM_C = '!c:example.org';

function merge(overrides: Partial<Merge> = {}): Merge {
  return {
    name: 'Jane Doe',
    primary: ROOM_A,
    children: [
      { roomId: ROOM_A, icon: null },
      { roomId: ROOM_B, icon: null },
    ],
    autoFollow: true,
    lastManualTarget: ROOM_A,
    ...overrides,
  };
}

describe('createMerge', () => {
  it('creates a merge with a synthetic id and seeds lastManualTarget from primary', () => {
    const store = new MergedRoomsStore();
    const id = store.createMerge('Jane Doe', [ROOM_A, ROOM_B], ROOM_A);

    expect(store.merges[id]).toEqual(merge());
  });

  it('generates a fresh id per call', () => {
    const store = new MergedRoomsStore();
    const first = store.createMerge('One', [ROOM_A, ROOM_B], ROOM_A);
    const second = store.createMerge('Two', [ROOM_A, ROOM_C], ROOM_A);

    expect(first).not.toBe(second);
    expect(Object.keys(store.merges)).toHaveLength(2);
  });

  it('rejects a primary room that is not one of the children', () => {
    const store = new MergedRoomsStore();
    expect(() => store.createMerge('Jane Doe', [ROOM_A, ROOM_B], ROOM_C)).toThrow();
    expect(store.list).toHaveLength(0);
  });

  it('requires at least two children', () => {
    const store = new MergedRoomsStore();
    expect(() => store.createMerge('Solo', [ROOM_A], ROOM_A)).toThrow();
  });

  it('deduplicates repeated child room ids before checking the minimum', () => {
    const store = new MergedRoomsStore();
    expect(() => store.createMerge('Dup', [ROOM_A, ROOM_A], ROOM_A)).toThrow();
  });

  it('defaults auto-follow on', () => {
    const store = new MergedRoomsStore();
    const id = store.createMerge('Jane Doe', [ROOM_A, ROOM_B], ROOM_A);

    expect(store.merges[id].autoFollow).toBe(true);
    expect(store.merges[id]).not.toHaveProperty('notifications');
  });

  it('serialises a created merge without a notifications key', () => {
    const store = new MergedRoomsStore();
    const id = store.createMerge('Jane Doe', [ROOM_A, ROOM_B], ROOM_A);

    const stored = JSON.parse(JSON.stringify(store.merges)) as Record<string, object>;
    expect(Object.keys(stored[id]).toSorted()).toEqual([
      'autoFollow',
      'children',
      'lastManualTarget',
      'name',
      'primary',
    ]);
  });
});

describe('addChild / removeChild', () => {
  it('adds a child room with an optional icon', () => {
    const store = new MergedRoomsStore();
    const id = store.createMerge('Jane Doe', [ROOM_A, ROOM_B], ROOM_A);

    store.addChild(id, ROOM_C, 'mxc://example.org/icon');

    expect(store.merges[id].children).toEqual([
      { roomId: ROOM_A, icon: null },
      { roomId: ROOM_B, icon: null },
      { roomId: ROOM_C, icon: 'mxc://example.org/icon' },
    ]);
  });

  it('is a no-op when the room is already a child', () => {
    const store = new MergedRoomsStore();
    const id = store.createMerge('Jane Doe', [ROOM_A, ROOM_B], ROOM_A);

    store.addChild(id, ROOM_A);

    expect(store.merges[id].children).toHaveLength(2);
  });

  it('removes a non-primary child while keeping the merge intact', () => {
    const store = new MergedRoomsStore();
    const id = store.createMerge('Jane Doe', [ROOM_A, ROOM_B, ROOM_C], ROOM_A);

    store.removeChild(id, ROOM_C);

    expect(store.merges[id]).toBeDefined();
    expect(store.merges[id].children.map((child) => child.roomId)).toEqual([ROOM_A, ROOM_B]);
    expect(store.merges[id].primary).toBe(ROOM_A);
  });

  it('auto-dissolves the merge when removal would drop it below two children', () => {
    const store = new MergedRoomsStore();
    const id = store.createMerge('Jane Doe', [ROOM_A, ROOM_B], ROOM_A);

    store.removeChild(id, ROOM_B);

    expect(store.merges[id]).toBeUndefined();
    expect(store.list).toHaveLength(0);
  });

  it('reassigns primary to a remaining child when the primary room is removed', () => {
    const store = new MergedRoomsStore();
    const id = store.createMerge('Jane Doe', [ROOM_A, ROOM_B, ROOM_C], ROOM_A);

    store.removeChild(id, ROOM_A);

    const updated = store.merges[id];
    expect(updated.primary).not.toBe(ROOM_A);
    expect(updated.children.some((child) => child.roomId === updated.primary)).toBe(true);
  });

  it('reassigns lastManualTarget too when it pointed at the removed primary', () => {
    const store = new MergedRoomsStore();
    const id = store.createMerge('Jane Doe', [ROOM_A, ROOM_B, ROOM_C], ROOM_A);

    store.removeChild(id, ROOM_A);

    const updated = store.merges[id];
    expect(updated.lastManualTarget).toBe(updated.primary);
  });

  it('does nothing when removing a room that is not a child', () => {
    const store = new MergedRoomsStore();
    const id = store.createMerge('Jane Doe', [ROOM_A, ROOM_B], ROOM_A);

    store.removeChild(id, ROOM_C);

    expect(store.merges[id].children).toHaveLength(2);
  });

  it('does nothing when the merge does not exist', () => {
    const store = new MergedRoomsStore();
    expect(() => {
      store.removeChild('missing', ROOM_A);
    }).not.toThrow();
  });
});

describe('dissolveMerge', () => {
  it('deletes the whole merge entry', () => {
    const store = new MergedRoomsStore();
    const id = store.createMerge('Jane Doe', [ROOM_A, ROOM_B], ROOM_A);

    store.dissolveMerge(id);

    expect(store.merges[id]).toBeUndefined();
  });

  it('is a no-op for an unknown id', () => {
    const store = new MergedRoomsStore();
    expect(() => {
      store.dissolveMerge('missing');
    }).not.toThrow();
  });
});

describe('rename / setPrimary', () => {
  it('renames a merge', () => {
    const store = new MergedRoomsStore();
    const id = store.createMerge('Jane Doe', [ROOM_A, ROOM_B], ROOM_A);

    store.rename(id, 'Jane (work)');

    expect(store.merges[id].name).toBe('Jane (work)');
  });

  it('changes primary to another existing child', () => {
    const store = new MergedRoomsStore();
    const id = store.createMerge('Jane Doe', [ROOM_A, ROOM_B], ROOM_A);

    store.setPrimary(id, ROOM_B);

    expect(store.merges[id].primary).toBe(ROOM_B);
  });

  it('rejects setting primary to a room outside the merge', () => {
    const store = new MergedRoomsStore();
    const id = store.createMerge('Jane Doe', [ROOM_A, ROOM_B], ROOM_A);

    expect(() => {
      store.setPrimary(id, ROOM_C);
    }).toThrow();
  });
});

describe('auto-follow and manual targeting', () => {
  it('toggles auto-follow without touching lastManualTarget', () => {
    const store = new MergedRoomsStore();
    const id = store.createMerge('Jane Doe', [ROOM_A, ROOM_B], ROOM_A);

    store.setAutoFollow(id, false);

    expect(store.merges[id].autoFollow).toBe(false);
    expect(store.merges[id].lastManualTarget).toBe(ROOM_A);
  });

  it('pickManualTarget updates lastManualTarget to an existing child', () => {
    const store = new MergedRoomsStore();
    const id = store.createMerge('Jane Doe', [ROOM_A, ROOM_B], ROOM_A);

    store.pickManualTarget(id, ROOM_B);

    expect(store.merges[id].lastManualTarget).toBe(ROOM_B);
  });

  it('rejects picking a manual target outside the merge', () => {
    const store = new MergedRoomsStore();
    const id = store.createMerge('Jane Doe', [ROOM_A, ROOM_B], ROOM_A);

    expect(() => {
      store.pickManualTarget(id, ROOM_C);
    }).toThrow();
  });
});

describe('setChildIcon', () => {
  it('sets and clears a child icon', () => {
    const store = new MergedRoomsStore();
    const id = store.createMerge('Jane Doe', [ROOM_A, ROOM_B], ROOM_A);

    store.setChildIcon(id, ROOM_B, 'mxc://example.org/icon');
    expect(store.merges[id].children.find((child) => child.roomId === ROOM_B)?.icon).toBe(
      'mxc://example.org/icon'
    );

    store.setChildIcon(id, ROOM_B, null);
    expect(store.merges[id].children.find((child) => child.roomId === ROOM_B)?.icon).toBeNull();
  });

  it('rejects a room that is not a child of the merge', () => {
    const store = new MergedRoomsStore();
    const id = store.createMerge('Jane Doe', [ROOM_A, ROOM_B], ROOM_A);

    expect(() => {
      store.setChildIcon(id, ROOM_C, 'mxc://example.org/icon');
    }).toThrow();
  });
});

describe('room exclusivity', () => {
  it('allows the same room to belong to two different merges at once', () => {
    const store = new MergedRoomsStore();
    const first = store.createMerge('First', [ROOM_A, ROOM_B], ROOM_A);
    const second = store.createMerge('Second', [ROOM_A, ROOM_C], ROOM_A);

    expect(store.merges[first].children.some((child) => child.roomId === ROOM_A)).toBe(true);
    expect(store.merges[second].children.some((child) => child.roomId === ROOM_A)).toBe(true);
  });
});

describe('mergeIdForChildRoom', () => {
  it('finds the merge owning a hidden child room', () => {
    expect(mergeIdForChildRoom({ merge1: merge() }, ROOM_B)).toBe('merge1');
  });

  it('returns null for a room that is not any merge’s child', () => {
    expect(mergeIdForChildRoom({ merge1: merge() }, ROOM_C)).toBeNull();
  });

  it('returns null for a merge id itself, not just an unrelated room', () => {
    expect(mergeIdForChildRoom({ merge1: merge() }, 'merge1')).toBeNull();
  });

  it('returns a match even when the room is shared across merges', () => {
    const merges = {
      first: merge({
        children: [
          { roomId: ROOM_A, icon: null },
          { roomId: ROOM_C, icon: null },
        ],
      }),
      second: merge(),
    };
    expect(mergeIdForChildRoom(merges, ROOM_A)).toBe('first');
  });
});

describe('list', () => {
  it('projects the map into an array carrying the merge id', () => {
    const store = new MergedRoomsStore();
    const id = store.createMerge('Jane Doe', [ROOM_A, ROOM_B], ROOM_A);

    expect(store.list).toEqual([{ id, ...merge() }]);
  });
});

describe('replace', () => {
  it('swaps the whole map, used to adopt a synced document', () => {
    const store = new MergedRoomsStore();
    store.createMerge('Jane Doe', [ROOM_A, ROOM_B], ROOM_A);

    store.replace({ replaced: merge({ name: 'Replaced' }) });

    expect(Object.keys(store.merges)).toEqual(['replaced']);
    expect(store.merges.replaced.name).toBe('Replaced');
  });
});

describe('successorOf', () => {
  it('hands a dissolved merge to its primary child', () => {
    const store = new MergedRoomsStore();
    const id = store.createMerge('Jane Doe', [ROOM_A, ROOM_B], ROOM_B);

    store.dissolveMerge(id);

    expect(store.successorOf(id)).toBe(ROOM_B);
  });

  it('hands an auto-dissolved merge to the child left over, even when the primary was removed', () => {
    const store = new MergedRoomsStore();
    const id = store.createMerge('Jane Doe', [ROOM_A, ROOM_B], ROOM_A);

    store.removeChild(id, ROOM_A);

    expect(store.successorOf(id)).toBe(ROOM_B);
  });

  it('hands a merge that a synced document drops to its primary child', () => {
    const store = new MergedRoomsStore();
    store.replace({ gone: merge({ primary: ROOM_B }), kept: merge() });

    store.replace({ kept: merge() });

    expect(store.successorOf('gone')).toBe(ROOM_B);
    expect(store.successorOf('kept')).toBeNull();
  });
});

describe('parseMerges', () => {
  it('parses a well-formed document', () => {
    const parsed = parseMerges({ id1: merge() });
    expect(parsed).toEqual({ id1: merge() });
  });

  it('returns an empty map for non-object input', () => {
    expect(parseMerges(null)).toEqual({});
    expect(parseMerges('nope')).toEqual({});
    expect(parseMerges([])).toEqual({});
  });

  it('drops a merge entry with fewer than two children', () => {
    const parsed = parseMerges({
      id1: merge({ children: [{ roomId: ROOM_A, icon: null }] }),
    });
    expect(parsed).toEqual({});
  });

  it('drops a merge entry whose primary is not one of its children', () => {
    const parsed = parseMerges({ id1: merge({ primary: ROOM_C }) });
    expect(parsed).toEqual({});
  });

  it('parses a stored merge that carries a legacy notifications mode and drops the field', () => {
    const parsed = parseMerges({ id1: { ...merge(), notifications: 'mute' } });

    expect(parsed).toEqual({ id1: merge() });
    expect(parsed.id1).not.toHaveProperty('notifications');
  });

  it('parses a stored merge without a notifications mode', () => {
    const parsed = parseMerges({ id1: merge() });

    expect(Object.keys(parsed)).toEqual(['id1']);
    expect(parsed.id1).not.toHaveProperty('notifications');
  });

  it('keeps valid entries alongside malformed ones instead of failing the whole document', () => {
    const parsed = parseMerges({
      good: merge(),
      bad: { name: 'Missing fields' },
    });
    expect(Object.keys(parsed)).toEqual(['good']);
  });

  it('treats a child with a missing icon field as icon: null', () => {
    const parsed = parseMerges({
      id1: merge({ children: [{ roomId: ROOM_A }, { roomId: ROOM_B, icon: null }] as never }),
    });
    expect(parsed.id1.children).toEqual([
      { roomId: ROOM_A, icon: null },
      { roomId: ROOM_B, icon: null },
    ]);
  });

  it('drops a child whose icon is a non-string, non-null value', () => {
    const parsed = parseMerges({
      id1: merge({
        children: [
          { roomId: ROOM_A, icon: null },
          { roomId: ROOM_B, icon: 42 },
        ] as never,
      }),
    });
    // only one valid child remains, which falls below the two-child minimum
    expect(parsed).toEqual({});
  });
});

import { describe, expect, it } from 'vitest';
import type { LayoutNode } from './layout';
import {
  closeGroup,
  closeTabInGroup,
  createInitialLayout,
  findGroup,
  getAllGroups,
  openTabInGroup,
  selectTabInGroup,
  splitGroup,
  updateSplitRatio,
  updateTabsAcrossGroups,
} from './layout';

describe('Recursive split layout tree', () => {
  it('supports horizontal and vertical splits and auto-collapse on close', () => {
    let layout: LayoutNode = createInitialLayout();
    layout = openTabInGroup(layout, 'group-1', {
      id: 'note:A.typ',
      kind: 'note',
      title: 'A',
      relPath: 'A.typ',
    });

    // Split Right (horizontal)
    const r1 = splitGroup(layout, 'group-1', 'horizontal');
    layout = r1.layout;
    expect(layout.type).toBe('split');
    expect(getAllGroups(layout)).toHaveLength(2);

    // Open different note in second group, then Split Down (vertical)
    layout = openTabInGroup(layout, r1.newGroupId, {
      id: 'service:builtin-cif',
      kind: 'service',
      title: 'CIF',
      servicePresetId: 'builtin-cif',
    });
    const r2 = splitGroup(layout, r1.newGroupId, 'vertical');
    layout = r2.layout;
    expect(getAllGroups(layout)).toHaveLength(3);

    // Clamp split ratio bounds
    if (layout.type === 'split') {
      const clampedLow = updateSplitRatio(layout, layout.id, 0.01);
      expect(clampedLow.type === 'split' && clampedLow.ratio).toBe(0.15);
      const clampedHigh = updateSplitRatio(layout, layout.id, 0.99);
      expect(clampedHigh.type === 'split' && clampedHigh.ratio).toBe(0.85);
    }

    // Closing last tab in group-3 auto-collapses its split branch
    const activeInG3 = findGroup(layout, r2.newGroupId)?.activeTabId;
    expect(activeInG3).toBeTruthy();
    const c1 = closeTabInGroup(layout, r2.newGroupId, activeInG3!);
    layout = c1.layout;
    expect(getAllGroups(layout)).toHaveLength(2);

    // Closing group-2 explicitly returns single root group
    const c2 = closeGroup(layout, r1.newGroupId);
    layout = c2.layout;
    expect(layout.type).toBe('group');
    expect(getAllGroups(layout)).toHaveLength(1);
  });

  it('updates and removes note tabs across multiple split groups on rename/delete', () => {
    let layout: LayoutNode = createInitialLayout();
    layout = openTabInGroup(layout, 'group-1', {
      id: 'note:Old.typ',
      kind: 'note',
      title: 'Old',
      relPath: 'Old.typ',
    });
    const r1 = splitGroup(layout, 'group-1', 'horizontal');
    layout = openTabInGroup(r1.layout, r1.newGroupId, {
      id: 'note:Other.typ',
      kind: 'note',
      title: 'Other',
      relPath: 'Other.typ',
    });
    layout = selectTabInGroup(layout, 'group-1', 'note:Old.typ');

    const renamed = updateTabsAcrossGroups(layout, (tab) =>
      tab.relPath === 'Old.typ'
        ? { ...tab, id: 'note:New.typ', title: 'New', relPath: 'New.typ' }
        : tab
    );
    expect(findGroup(renamed, 'group-1')?.tabs[0].relPath).toBe('New.typ');

    const deleted = updateTabsAcrossGroups(renamed, (tab) =>
      tab.relPath === 'Other.typ' ? null : tab
    );
    expect(findGroup(deleted, r1.newGroupId)?.tabs).toHaveLength(1);
    expect(findGroup(deleted, r1.newGroupId)?.tabs[0].relPath).toBe('New.typ');
  });
});

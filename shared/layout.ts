export interface WorkspaceTab {
  id: string;
  kind: 'note' | 'graph' | 'pdf' | 'sketch' | 'service' | 'snippets';
  title: string;
  relPath?: string;
  pdfPath?: string;
  isVaultPdf?: boolean;
  sketchPath?: string;
  servicePresetId?: string;
  serviceInitialUrl?: string;
}

export interface EditorGroupNode {
  type: 'group';
  id: string;
  tabs: WorkspaceTab[];
  activeTabId: string | null;
}

export interface SplitBranchNode {
  type: 'split';
  id: string;
  direction: 'horizontal' | 'vertical';
  ratio: number;
  first: LayoutNode;
  second: LayoutNode;
}

export type LayoutNode = EditorGroupNode | SplitBranchNode;

let seqCounter = 1;
function nextNodeId(prefix: string): string {
  seqCounter += 1;
  return `${prefix}-${seqCounter}`;
}

export function clampSplitRatio(ratio: number): number {
  return Math.min(0.85, Math.max(0.15, Number.isFinite(ratio) ? ratio : 0.5));
}

export function createInitialLayout(): EditorGroupNode {
  return {
    type: 'group',
    id: 'group-1',
    tabs: [],
    activeTabId: null,
  };
}

export function findGroup(
  node: LayoutNode,
  groupId: string
): EditorGroupNode | null {
  if (node.type === 'group') {
    return node.id === groupId ? node : null;
  }
  return findGroup(node.first, groupId) ?? findGroup(node.second, groupId);
}

export function getAllGroups(node: LayoutNode): EditorGroupNode[] {
  if (node.type === 'group') return [node];
  return [...getAllGroups(node.first), ...getAllGroups(node.second)];
}

export function getFirstGroupId(node: LayoutNode): string {
  if (node.type === 'group') return node.id;
  return getFirstGroupId(node.first);
}

export function openTabInGroup(
  node: LayoutNode,
  groupId: string,
  tab: WorkspaceTab
): LayoutNode {
  if (node.type === 'group') {
    if (node.id !== groupId) return node;
    const existingIdx = node.tabs.findIndex((t) => t.id === tab.id);
    if (existingIdx >= 0) {
      const nextTabs = [...node.tabs];
      nextTabs[existingIdx] = { ...nextTabs[existingIdx], ...tab };
      return { ...node, tabs: nextTabs, activeTabId: tab.id };
    }
    return {
      ...node,
      tabs: [...node.tabs, tab],
      activeTabId: tab.id,
    };
  }
  const nextFirst = openTabInGroup(node.first, groupId, tab);
  const nextSecond = openTabInGroup(node.second, groupId, tab);
  if (nextFirst === node.first && nextSecond === node.second) return node;
  return { ...node, first: nextFirst, second: nextSecond };
}

export function selectTabInGroup(
  node: LayoutNode,
  groupId: string,
  tabId: string
): LayoutNode {
  if (node.type === 'group') {
    if (node.id !== groupId) return node;
    if (!node.tabs.some((t) => t.id === tabId)) return node;
    return { ...node, activeTabId: tabId };
  }
  const nextFirst = selectTabInGroup(node.first, groupId, tabId);
  const nextSecond = selectTabInGroup(node.second, groupId, tabId);
  if (nextFirst === node.first && nextSecond === node.second) return node;
  return { ...node, first: nextFirst, second: nextSecond };
}

function collapseRemovedGroup(
  node: LayoutNode,
  targetGroupId: string
): LayoutNode | null {
  if (node.type === 'group') {
    return node.id === targetGroupId ? null : node;
  }
  const nextFirst = collapseRemovedGroup(node.first, targetGroupId);
  const nextSecond = collapseRemovedGroup(node.second, targetGroupId);
  if (!nextFirst && !nextSecond) return null;
  if (!nextFirst) return nextSecond;
  if (!nextSecond) return nextFirst;
  if (nextFirst === node.first && nextSecond === node.second) return node;
  return { ...node, first: nextFirst, second: nextSecond };
}

export function closeGroup(
  root: LayoutNode,
  groupId: string
): { layout: LayoutNode; nextFocusedGroupId: string } {
  const groups = getAllGroups(root);
  if (groups.length <= 1) {
    if (root.type === 'group' && root.id === groupId) {
      return {
        layout: { ...root, tabs: [], activeTabId: null },
        nextFocusedGroupId: root.id,
      };
    }
    return { layout: root, nextFocusedGroupId: getFirstGroupId(root) };
  }
  const nextLayout = collapseRemovedGroup(root, groupId) ?? root;
  return {
    layout: nextLayout,
    nextFocusedGroupId: getFirstGroupId(nextLayout),
  };
}

export function closeTabInGroup(
  root: LayoutNode,
  groupId: string,
  tabId: string
): { layout: LayoutNode; nextFocusedGroupId: string } {
  const target = findGroup(root, groupId);
  if (!target) {
    return { layout: root, nextFocusedGroupId: getFirstGroupId(root) };
  }

  const idx = target.tabs.findIndex((t) => t.id === tabId);
  if (idx < 0) {
    return { layout: root, nextFocusedGroupId: groupId };
  }

  const nextTabs = target.tabs.filter((t) => t.id !== tabId);
  if (nextTabs.length === 0 && getAllGroups(root).length > 1) {
    return closeGroup(root, groupId);
  }

  const nextActiveId =
    target.activeTabId === tabId
      ? nextTabs[Math.min(idx, nextTabs.length - 1)]?.id ?? null
      : target.activeTabId;

  const replaceGroup = (node: LayoutNode): LayoutNode => {
    if (node.type === 'group') {
      if (node.id !== groupId) return node;
      return { ...node, tabs: nextTabs, activeTabId: nextActiveId };
    }
    const f = replaceGroup(node.first);
    const s = replaceGroup(node.second);
    return f === node.first && s === node.second
      ? node
      : { ...node, first: f, second: s };
  };

  return {
    layout: replaceGroup(root),
    nextFocusedGroupId: groupId,
  };
}

export function splitGroup(
  root: LayoutNode,
  groupId: string,
  direction: 'horizontal' | 'vertical',
  initialTab?: WorkspaceTab
): { layout: LayoutNode; newGroupId: string } {
  const target = findGroup(root, groupId);
  if (!target) {
    return { layout: root, newGroupId: groupId };
  }

  const newGroupId = nextNodeId('group');
  const seedTab =
    initialTab ??
    target.tabs.find((t) => t.id === target.activeTabId) ??
    target.tabs[0];

  const newGroup: EditorGroupNode = {
    type: 'group',
    id: newGroupId,
    tabs: seedTab ? [{ ...seedTab }] : [],
    activeTabId: seedTab ? seedTab.id : null,
  };

  const replace = (node: LayoutNode): LayoutNode => {
    if (node.type === 'group') {
      if (node.id !== groupId) return node;
      return {
        type: 'split',
        id: nextNodeId('split'),
        direction,
        ratio: 0.5,
        first: node,
        second: newGroup,
      };
    }
    const f = replace(node.first);
    const s = replace(node.second);
    return f === node.first && s === node.second
      ? node
      : { ...node, first: f, second: s };
  };

  return {
    layout: replace(root),
    newGroupId,
  };
}

export function updateSplitRatio(
  node: LayoutNode,
  splitId: string,
  ratio: number
): LayoutNode {
  if (node.type === 'group') return node;
  if (node.id === splitId) {
    return { ...node, ratio: clampSplitRatio(ratio) };
  }
  const f = updateSplitRatio(node.first, splitId, ratio);
  const s = updateSplitRatio(node.second, splitId, ratio);
  if (f === node.first && s === node.second) return node;
  return { ...node, first: f, second: s };
}

export function updateTabsAcrossGroups(
  node: LayoutNode,
  mapper: (tab: WorkspaceTab) => WorkspaceTab | null
): LayoutNode {
  if (node.type === 'group') {
    let changed = false;
    const nextTabs: WorkspaceTab[] = [];
    for (const tab of node.tabs) {
      const mapped = mapper(tab);
      if (mapped === null) {
        changed = true;
      } else {
        if (mapped !== tab) changed = true;
        nextTabs.push(mapped);
      }
    }
    if (!changed) return node;
    const stillHasActive = nextTabs.some((t) => t.id === node.activeTabId);
    const nextActiveId = stillHasActive
      ? node.activeTabId
      : nextTabs[nextTabs.length - 1]?.id ?? null;
    return { ...node, tabs: nextTabs, activeTabId: nextActiveId };
  }

  const f = updateTabsAcrossGroups(node.first, mapper);
  const s = updateTabsAcrossGroups(node.second, mapper);
  if (f === node.first && s === node.second) return node;
  return { ...node, first: f, second: s };
}

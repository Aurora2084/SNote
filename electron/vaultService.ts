import fsSync, { type FSWatcher } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  BacklinkOccurrence,
  FileTreeNode,
  GraphEdge,
  GraphNode,
  NoteRecord,
  RenameNoteResult,
  ResolvedWikilink,
  SearchResult,
  UnlinkedMention,
  VaultIndex,
} from '../shared/types';
import {
  extractHeadings,
  extractTitle,
  extractWikilinks,
  findUnlinkedMentions,
  getBaseNameNoExt,
  normalizeRelPath,
  resolveWikilinkTarget,
  rewriteWikilinksOnRename,
  stripTypExt,
} from '../shared/wikilink';

interface RawNoteEntry {
  relPath: string;
  absPath: string;
  mtime: number;
  content: string;
}

export class VaultService {
  private vaultPath = '';
  private rawNotes = new Map<string, RawNoteEntry>();
  private index: VaultIndex | null = null;
  private watcher: FSWatcher | null = null;
  private watchTimer: NodeJS.Timeout | null = null;
  private suppressWatchUntil = 0;
  private onChangedCallback: ((index: VaultIndex) => void) | null = null;

  setOnChangedCallback(cb: ((index: VaultIndex) => void) | null): void {
    this.onChangedCallback = cb;
  }

  getVaultPath(): string {
    return this.vaultPath;
  }

  getAllRelPaths(): string[] {
    return Array.from(this.rawNotes.keys());
  }

  getIndex(): VaultIndex {
    if (!this.index) {
      throw new Error('Vault has not been opened yet');
    }
    return this.index;
  }

  private resolveSafePath(relPath: string): string {
    if (!this.vaultPath) {
      throw new Error('No vault is open');
    }
    const norm = normalizeRelPath(relPath);
    const root = path.resolve(this.vaultPath);
    const target = path.resolve(root, norm);
    const rel = path.relative(root, target);
    if (rel.startsWith('..') || path.isAbsolute(rel)) {
      throw new Error(`Unsafe path outside vault: ${relPath}`);
    }
    return target;
  }

  private suppressWatch(ms = 600): void {
    this.suppressWatchUntil = Math.max(this.suppressWatchUntil, Date.now() + ms);
  }

  async openVault(vaultPath: string): Promise<VaultIndex> {
    const resolved = path.resolve(vaultPath);
    await fs.mkdir(resolved, { recursive: true });
    this.vaultPath = resolved;
    const index = await this.rescan();
    this.startWatching();
    return index;
  }

  dispose(): void {
    if (this.watchTimer) {
      clearTimeout(this.watchTimer);
      this.watchTimer = null;
    }
    if (this.watcher) {
      this.watcher.close();
      this.watcher = null;
    }
  }

  private startWatching(): void {
    this.dispose();
    if (!this.vaultPath) return;

    try {
      this.watcher = fsSync.watch(
        this.vaultPath,
        { recursive: true },
        (_event, filename) => {
          if (Date.now() < this.suppressWatchUntil) return;
          if (filename) {
            const str = String(filename).replace(/\\/g, '/');
            if (
              str.includes('.snote-preview-') ||
              str.includes('.snote-pdf-') ||
              str.split('/').some((seg) => seg.startsWith('.'))
            ) {
              return;
            }
          }
          if (this.watchTimer) clearTimeout(this.watchTimer);
          this.watchTimer = setTimeout(() => {
            this.rescan()
              .then((idx) => {
                this.onChangedCallback?.(idx);
              })
              .catch(() => {});
          }, 300);
        }
      );
    } catch {
      // fs.watch recursive fallback: manual refresh still works
    }
  }

  async rescan(): Promise<VaultIndex> {
    if (!this.vaultPath) {
      throw new Error('No vault is open');
    }
    const nextRaw = new Map<string, RawNoteEntry>();
    const tree = await this.scanDir('', nextRaw);
    this.rawNotes = nextRaw;
    this.index = this.buildIndex(tree);
    return this.index;
  }

  private async scanDir(
    relDir: string,
    rawMap: Map<string, RawNoteEntry>
  ): Promise<FileTreeNode[]> {
    const absDir = relDir ? path.join(this.vaultPath, relDir) : this.vaultPath;
    const entries = await fs.readdir(absDir, { withFileTypes: true });

    const folders: FileTreeNode[] = [];
    const files: FileTreeNode[] = [];

    for (const entry of entries) {
      if (
        entry.name.startsWith('.') ||
        entry.name === 'node_modules'
      ) {
        continue;
      }

      const relPath = normalizeRelPath(
        relDir ? `${relDir}/${entry.name}` : entry.name
      );
      const absPath = path.join(absDir, entry.name);

      if (entry.isDirectory()) {
        const children = await this.scanDir(relPath, rawMap);
        folders.push({
          type: 'folder',
          name: entry.name,
          relPath,
          children,
        });
      } else if (entry.isFile() && /\.typ$/i.test(entry.name)) {
        const [stat, content] = await Promise.all([
          fs.stat(absPath),
          fs.readFile(absPath, 'utf-8'),
        ]);
        rawMap.set(relPath, {
          relPath,
          absPath,
          mtime: stat.mtimeMs,
          content,
        });
        files.push({
          type: 'file',
          fileKind: 'note',
          name: entry.name,
          relPath,
          noteId: stripTypExt(relPath),
        });
      } else if (entry.isFile() && /\.sketch\.json$/i.test(entry.name)) {
        files.push({
          type: 'file',
          fileKind: 'sketch',
          name: entry.name,
          relPath,
        });
      } else if (entry.isFile() && /\.pdf$/i.test(entry.name)) {
        files.push({
          type: 'file',
          fileKind: 'pdf',
          name: entry.name,
          relPath,
        });
      } else if (entry.isFile() && /\.cif$/i.test(entry.name)) {
        files.push({
          type: 'file',
          fileKind: 'cif',
          name: entry.name,
          relPath,
        });
      } else if (entry.isFile() && /\.ipynb$/i.test(entry.name)) {
        files.push({
          type: 'file',
          fileKind: 'ipynb',
          name: entry.name,
          relPath,
        });
      }
    }

    const sortByName = (a: FileTreeNode, b: FileTreeNode) =>
      a.name.localeCompare(b.name, 'zh-CN', { numeric: true, sensitivity: 'base' });
    folders.sort(sortByName);
    files.sort(sortByName);
    return [...folders, ...files];
  }

  private buildIndex(tree: FileTreeNode[]): VaultIndex {
    const allRelPaths = Array.from(this.rawNotes.keys());
    const notes: Record<string, NoteRecord> = {};
    const backlinks: Record<string, BacklinkOccurrence[]> = {};

    for (const relPath of allRelPaths) {
      backlinks[relPath] = [];
    }

    const graphNodesMap = new Map<string, GraphNode>();
    const edgeSet = new Set<string>();
    const edges: GraphEdge[] = [];

    // First pass: create NoteRecord for every file
    for (const [relPath, entry] of this.rawNotes.entries()) {
      const name = getBaseNameNoExt(relPath);
      const title = extractTitle(entry.content, name);
      const headings = extractHeadings(entry.content);
      const rawLinks = extractWikilinks(entry.content);

      const outgoingLinks: ResolvedWikilink[] = rawLinks.map((lnk) => ({
        ...lnk,
        resolvedRelPath: resolveWikilinkTarget(lnk.target, relPath, allRelPaths),
      }));

      notes[relPath] = {
        relPath,
        id: stripTypExt(relPath),
        name,
        title,
        mtime: entry.mtime,
        headings,
        outgoingLinks,
      };

      graphNodesMap.set(relPath, {
        id: relPath,
        label: name,
        relPath,
        resolved: true,
        degree: 0,
      });
    }

    // Second pass: populate backlinks & graph edges (including ghost nodes)
    for (const note of Object.values(notes)) {
      for (const link of note.outgoingLinks) {
        if (link.resolvedRelPath && backlinks[link.resolvedRelPath]) {
          backlinks[link.resolvedRelPath].push({
            sourceRelPath: note.relPath,
            sourceName: note.name,
            sourceTitle: note.title,
            line: link.line,
            col: link.col,
            context: link.context,
            raw: link.raw,
          });
        }

        const targetNodeId =
          link.resolvedRelPath ?? `unresolved:${link.target.toLowerCase()}`;

        if (!graphNodesMap.has(targetNodeId)) {
          graphNodesMap.set(targetNodeId, {
            id: targetNodeId,
            label: link.target,
            relPath: null,
            resolved: false,
            degree: 0,
          });
        }

        const edgeKey = `${note.relPath}-->${targetNodeId}`;
        if (!edgeSet.has(edgeKey)) {
          edgeSet.add(edgeKey);
          edges.push({ source: note.relPath, target: targetNodeId });
        }
      }
    }

    for (const edge of edges) {
      const src = graphNodesMap.get(edge.source);
      const dst = graphNodesMap.get(edge.target);
      if (src) src.degree += 1;
      if (dst) dst.degree += 1;
    }

    return {
      vaultPath: this.vaultPath,
      vaultName: path.basename(this.vaultPath),
      tree,
      notes,
      backlinks,
      graph: {
        nodes: Array.from(graphNodesMap.values()),
        edges,
      },
    };
  }

  private rebuildFromMemory(): VaultIndex {
    const existingTree = this.index?.tree;
    if (!existingTree) {
      throw new Error('Index not initialized');
    }
    this.index = this.buildIndex(existingTree);
    return this.index;
  }

  async readNote(relPath: string): Promise<string> {
    const norm = normalizeRelPath(relPath);
    const absPath = this.resolveSafePath(norm);
    const content = await fs.readFile(absPath, 'utf-8');
    const cached = this.rawNotes.get(norm);
    if (cached) {
      cached.content = content;
    }
    return content;
  }

  async writeNote(relPath: string, content: string): Promise<VaultIndex> {
    const norm = normalizeRelPath(relPath);
    const absPath = this.resolveSafePath(norm);
    this.suppressWatch();
    await fs.mkdir(path.dirname(absPath), { recursive: true });
    await fs.writeFile(absPath, content, 'utf-8');
    const stat = await fs.stat(absPath);

    const existed = this.rawNotes.has(norm);
    this.rawNotes.set(norm, {
      relPath: norm,
      absPath,
      mtime: stat.mtimeMs,
      content,
    });

    if (existed && this.index) {
      return this.rebuildFromMemory();
    }
    return this.rescan();
  }

  async createNote(
    relPath: string,
    initialContent?: string
  ): Promise<{ relPath: string; index: VaultIndex }> {
    let norm = normalizeRelPath(relPath);
    if (!/\.typ$/i.test(norm)) {
      norm = `${norm}.typ`;
    }
    const absPath = this.resolveSafePath(norm);

    try {
      await fs.access(absPath);
      // File already exists; just return it
      const index = await this.rescan();
      return { relPath: norm, index };
    } catch {
      // Does not exist; create it
    }

    const title = getBaseNameNoExt(norm);
    const content = initialContent ?? `= ${title}\n\n`;

    this.suppressWatch();
    await fs.mkdir(path.dirname(absPath), { recursive: true });
    await fs.writeFile(absPath, content, 'utf-8');
    const index = await this.rescan();
    return { relPath: norm, index };
  }

  async createFolder(relPath: string): Promise<VaultIndex> {
    const norm = normalizeRelPath(relPath);
    const absPath = this.resolveSafePath(norm);
    this.suppressWatch();
    await fs.mkdir(absPath, { recursive: true });
    return this.rescan();
  }

  async renameNote(
    oldRelPath: string,
    newRelPath: string,
    autoUpdateLinks = true
  ): Promise<{ result: RenameNoteResult; index: VaultIndex }> {
    const normOld = normalizeRelPath(oldRelPath);
    let normNew = normalizeRelPath(newRelPath);
    const oldAbs = this.resolveSafePath(normOld);
    const stat = await fs.stat(oldAbs);

    if (stat.isFile() && /\.typ$/i.test(normOld) && !/\.typ$/i.test(normNew)) {
      normNew = `${normNew}.typ`;
    }
    const newAbs = this.resolveSafePath(normNew);

    if (normOld === normNew) {
      return {
        result: { newRelPath: normNew, updatedFiles: [] },
        index: this.getIndex(),
      };
    }

    this.suppressWatch(1000);
    await fs.mkdir(path.dirname(newAbs), { recursive: true });
    await fs.rename(oldAbs, newAbs);

    // If renaming a .sketch.json, also rename sibling .svg if present
    if (stat.isFile() && /\.sketch\.json$/i.test(normOld)) {
      if (!/\.sketch\.json$/i.test(normNew)) {
        normNew = `${normNew.replace(/\.json$/i, '')}.sketch.json`;
        const adjustedAbs = this.resolveSafePath(normNew);
        await fs.rename(newAbs, adjustedAbs);
      }
      const oldSvgAbs = this.resolveSafePath(
        normOld.replace(/\.sketch\.json$/i, '.svg')
      );
      const newSvgAbs = this.resolveSafePath(
        normNew.replace(/\.sketch\.json$/i, '.svg')
      );
      await fs.rename(oldSvgAbs, newSvgAbs).catch(() => {});
    }

    const updatedFiles: string[] = [];

    if (stat.isFile() && autoUpdateLinks && /\.typ$/i.test(normOld)) {
      // Rescan first to get all post-rename paths
      await this.rescan();
      const allRelPathsAfter = this.getAllRelPaths();

      for (const [noteRelPath, entry] of this.rawNotes.entries()) {
        const rewritten = rewriteWikilinksOnRename(
          entry.content,
          normOld,
          normNew,
          noteRelPath,
          allRelPathsAfter
        );
        if (rewritten.changed) {
          await fs.writeFile(entry.absPath, rewritten.content, 'utf-8');
          entry.content = rewritten.content;
          updatedFiles.push(noteRelPath);
        }
      }
    }

    const index = await this.rescan();
    return {
      result: { newRelPath: normNew, updatedFiles },
      index,
    };
  }

  async deleteEntry(relPath: string): Promise<VaultIndex> {
    const norm = normalizeRelPath(relPath);
    const absPath = this.resolveSafePath(norm);
    this.suppressWatch();
    await fs.rm(absPath, { recursive: true, force: true });
    if (/\.sketch\.json$/i.test(norm)) {
      const svgAbs = this.resolveSafePath(
        norm.replace(/\.sketch\.json$/i, '.svg')
      );
      await fs.rm(svgAbs, { force: true }).catch(() => {});
    }
    return this.rescan();
  }

  async duplicateNote(
    relPath: string
  ): Promise<{ relPath: string; index: VaultIndex }> {
    const norm = normalizeRelPath(relPath);
    const absPath = this.resolveSafePath(norm);
    const content = await fs.readFile(absPath, 'utf-8');
    const dir = path.posix.dirname(norm);
    const base = getBaseNameNoExt(norm);

    let counter = 1;
    let candidate =
      dir === '.' ? `${base} (${counter}).typ` : `${dir}/${base} (${counter}).typ`;
    while (this.rawNotes.has(candidate)) {
      counter++;
      candidate =
        dir === '.' ? `${base} (${counter}).typ` : `${dir}/${base} (${counter}).typ`;
    }

    return this.createNote(candidate, content);
  }

  getAbsPath(relPath: string): string {
    return this.resolveSafePath(relPath);
  }

  getRawContentsMap(): Record<string, string> {
    const map: Record<string, string> = {};
    for (const [relPath, entry] of this.rawNotes.entries()) {
      map[relPath] = entry.content;
    }
    return map;
  }

  getUnlinkedMentions(targetRelPath: string): UnlinkedMention[] {
    const index = this.getIndex();
    const targetNote = index.notes[normalizeRelPath(targetRelPath)];
    if (!targetNote) return [];

    const notesContent: Record<
      string,
      { relPath: string; name: string; title: string; content: string }
    > = {};

    for (const [rel, entry] of this.rawNotes.entries()) {
      const rec = index.notes[rel];
      if (!rec) continue;
      notesContent[rel] = {
        relPath: rel,
        name: rec.name,
        title: rec.title,
        content: entry.content,
      };
    }

    return findUnlinkedMentions(
      targetNote.relPath,
      targetNote.name,
      targetNote.title,
      notesContent
    );
  }

  async linkUnlinkedMention(
    sourceRelPath: string,
    start: number,
    end: number,
    matchedText: string,
    targetLink: string
  ): Promise<{ changed: boolean; index: VaultIndex }> {
    const normSource = normalizeRelPath(sourceRelPath);
    const absPath = this.resolveSafePath(normSource);
    const currentContent = await fs.readFile(absPath, 'utf-8');

    const slice = currentContent.slice(start, end);
    if (slice !== matchedText) {
      return { changed: false, index: this.getIndex() };
    }

    const replacement =
      slice.toLowerCase() === targetLink.toLowerCase()
        ? `[[${slice}]]`
        : `[[${targetLink}|${slice}]]`;

    const nextContent =
      currentContent.slice(0, start) + replacement + currentContent.slice(end);
    const index = await this.writeNote(normSource, nextContent);
    return { changed: true, index };
  }

  searchVault(query: string): SearchResult[] {
    const trimmed = query.trim();
    if (!trimmed) return [];
    const lowerQuery = trimmed.toLowerCase();
    const index = this.getIndex();
    const results: SearchResult[] = [];

    for (const [relPath, entry] of this.rawNotes.entries()) {
      const rec = index.notes[relPath];
      if (!rec) continue;
      const lines = entry.content.split(/\r?\n/);
      const matches: { line: number; col: number; text: string }[] = [];

      // Also match filename/title
      for (let i = 0; i < lines.length; i++) {
        const lineText = lines[i];
        const colIdx = lineText.toLowerCase().indexOf(lowerQuery);
        if (colIdx >= 0) {
          matches.push({
            line: i + 1,
            col: colIdx + 1,
            text: lineText.trim(),
          });
        }
        if (matches.length >= 25) break;
      }

      if (
        matches.length > 0 ||
        rec.name.toLowerCase().includes(lowerQuery) ||
        rec.title.toLowerCase().includes(lowerQuery)
      ) {
        results.push({
          relPath,
          name: rec.name,
          title: rec.title,
          matches,
        });
      }
    }

    results.sort((a, b) => b.matches.length - a.matches.length);
    return results;
  }
}

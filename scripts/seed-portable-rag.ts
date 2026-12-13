import path from 'node:path';
import { ensurePortableLayoutSync, resolvePortableRagPath } from '../electron/portable';
import { RagService } from '../electron/ragService';
import { VaultService } from '../electron/vaultService';

async function main() {
  const portableRootArg = process.argv[2];
  if (!portableRootArg) {
    throw new Error('Usage: seed-rag <portableRoot>');
  }

  const portableRoot = path.resolve(portableRootArg);
  const paths = ensurePortableLayoutSync(portableRoot);
  const vaultService = new VaultService();
  const ragService = new RagService();
  ragService.setStorePathResolver((vp) => resolvePortableRagPath(paths, vp));

  try {
    const index = await vaultService.openVault(paths.noteDir);
    const stats = await ragService.syncFromVault(
      paths.noteDir,
      index,
      vaultService.getRawContentsMap()
    );
    console.log(
      `[seed-rag] Indexed ${stats.noteCount} notes, ${stats.chunkCount} chunks, ${stats.linkEdgeCount} links -> ${stats.storePath}`
    );
  } finally {
    vaultService.dispose();
  }
}

main().catch((err) => {
  console.error('[seed-rag] Failed:', err);
  process.exit(1);
});

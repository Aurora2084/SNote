import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

function usage() {
  console.log('Usage: npm run plugin:create -- <plugin-id> [--name "<Display Name>"] [--port <port>] [--ext <.ext>]');
  process.exit(1);
}

const args = process.argv.slice(2);
const id = args[0];
if (!id || id.startsWith('-')) {
  usage();
}

let displayName = id;
let port = 8900;
let ext = '.dat';

for (let i = 1; i < args.length; i++) {
  if (args[i] === '--name' && args[i + 1]) {
    displayName = args[++i];
  } else if (args[i] === '--port' && args[i + 1]) {
    port = Number.parseInt(args[++i], 10) || 8900;
  } else if (args[i] === '--ext' && args[i + 1]) {
    ext = args[++i];
    if (!ext.startsWith('.')) ext = `.${ext}`;
  }
}

const destDir = path.join(rootDir, 'plugins-src', id);
await fs.mkdir(destDir, { recursive: true });

const manifest = {
  id,
  name: displayName,
  version: '0.1.0',
  publisher: 'Custom Author',
  description: `${displayName} — SNote 本地端口扩展插件`,
  kind: 'custom',
  defaultUrl: `http://127.0.0.1:${port}`,
  startCommand: `python "\${pluginDir}/server.py" --port ${port} --vault "\${vault}"`,
  fileAssociations: [ext],
  buildScript: 'build.mjs',
};

const serverPy = `#!/usr/bin/env python3
import argparse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        html = f"""<!doctype html>
<html><body style="font-family:sans-serif;padding:24px;">
<h2>${displayName}</h2>
<p>Running from SNote plugin on port {self.server.server_address[1]}</p>
</body></html>"""
        body = html.encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--port", type=int, default=${port})
    p.add_argument("--vault", default="")
    args = p.parse_args()
    ThreadingHTTPServer(("127.0.0.1", args.port), Handler).serve_forever()
`;

const buildMjs = `import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outDir = process.env.SNOTE_PLUGIN_OUT;
await fs.copyFile(path.join(__dirname, 'server.py'), path.join(outDir, 'server.py'));
await fs.copyFile(path.join(__dirname, 'README.md'), path.join(outDir, 'README.md'));
`;

const readme = `# ${displayName} (${id})\n\nSNote 自定义本地服务扩展插件。运行 \`npm run build:plugins\` 即可自动打包分发。\n`;

await fs.writeFile(path.join(destDir, 'snote-plugin.json'), JSON.stringify(manifest, null, 2), 'utf-8');
await fs.writeFile(path.join(destDir, 'server.py'), serverPy, 'utf-8');
await fs.writeFile(path.join(destDir, 'build.mjs'), buildMjs, 'utf-8');
await fs.writeFile(path.join(destDir, 'README.md'), readme, 'utf-8');

console.log(`[plugin:create] Scaffolded plugin at ${destDir}`);
console.log('Run `npm run build:plugins` to build its .snote-plugin.zip package.');

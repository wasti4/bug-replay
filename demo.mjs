// Offline classroom demo. Only the compiled index and static assets are served.
// The editable source, environment files and developer API are not exposed.
import { createServer } from 'node:http';
import { existsSync, readFile } from 'node:fs';
import { extname } from 'node:path';
import { spawn } from 'node:child_process';

const root = new URL('./packages/web/dist/', import.meta.url);
if (!existsSync(new URL('index.html', root))) {
  console.error('Build missing. In the project root run npm ci and npm run build first.');
  process.exit(1);
}
const types = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};
const host = '127.0.0.1';
const server = createServer((req, res) => {
  const path = req.url.split('?')[0];
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (req.headers.host !== host + ':' + server.address().port) return res.writeHead(403).end();
  if (path === '/api/health') {
    return res
      .writeHead(200, { 'Content-Type': 'application/json' })
      .end('{"ai":false,"model":null}');
  }
  if (path === '/api/explain') {
    // Match the normal no-key response so the UI uses the local reference explanation.
    req.resume();
    return res
      .writeHead(503, { 'Content-Type': 'application/json' })
      .end('{"code":"no-key","message":"Offline demo"}');
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') return res.writeHead(405).end();
  const file = path === '/' ? 'index.html' : path.slice(1);
  const type = types[extname(file)];
  if (!type || (file !== 'index.html' && !/^assets\/[\w.-]+$/.test(file))) {
    return res.writeHead(404).end();
  }
  readFile(new URL(file, root), (err, data) => {
    if (err) return res.writeHead(404).end();
    res.writeHead(200, { 'Content-Type': type }).end(data);
  });
});
server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') server.listen(0, host);
  else throw err;
});
server.on('listening', () => {
  const address = 'http://' + host + ':' + server.address().port + '/';
  console.log('Bug Replay offline demo   ' + address);
  console.log('Keep this window open. Press Ctrl+C to stop.');
  if (process.argv.includes('--open') && process.platform === 'win32') {
    spawn('explorer.exe', [address], { windowsHide: true }).on('error', () =>
      console.log('Open the URL above in your browser.'),
    );
  }
});
server.listen(4173, host);

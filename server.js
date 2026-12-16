import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';

const BLOCKED_FILES = new Set([
  '/server.js',
  '/package.json',
  '/package-lock.json',
  '/metadata.json',
  '/bun.lock',
  '/firebase-applet-config.json',
]);

app.use((req, res, next) => {
  let reqPath;
  try {
    reqPath = path.posix.normalize(decodeURIComponent(req.path));
  } catch {
    return res.status(400).send('Bad request');
  }

  const lower = reqPath.toLowerCase();
  if (
    BLOCKED_FILES.has(lower) ||
    lower === '/node_modules' ||
    lower.startsWith('/node_modules/') ||
    lower === '/data' ||
    lower.startsWith('/data/') ||
    lower.split('/').some((seg) => seg.startsWith('.'))
  ) {
    return res.status(404).send('Not found');
  }
  next();
});

app.use(express.static(__dirname, { index: 'index.html' }));

app.listen(PORT, HOST, () => {
  console.log(`Server running at http://${HOST}:${PORT}`);
});

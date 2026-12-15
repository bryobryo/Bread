import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';

const file = new URL('./dist/index.html', import.meta.url);
const port = Number(process.env.PORT) || 5173;

createServer(async (req, res) => {
  if (req.url !== '/' && req.url !== '/index.html') {
    res.writeHead(404).end();
    return;
  }

  try {
    const html = await readFile(file);
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(html);
  } catch {
    res.writeHead(500).end('Run npm run build first.');
  }
}).listen(port, '127.0.0.1', () => console.log('Bread: http://127.0.0.1:' + port));

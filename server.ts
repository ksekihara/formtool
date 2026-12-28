import 'dotenv/config';
import path from 'node:path';
import zlib from 'node:zlib';
import express from 'express';
import { createApiApp } from './server/app';
import { attachCollabWebSocketServer } from './server/collab';

const PORT = Number(process.env.PORT || 3000);

const COMPRESSIBLE_CT_RE =
  /^(?:text\/(?:html|css|plain|javascript|xml)|application\/(?:javascript|x-javascript|json|xml|wasm)|image\/svg\+xml)/i;

function createAssetGzipMiddleware(): express.RequestHandler {
  return (req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      next();
      return;
    }
    const ae = req.header('accept-encoding') || '';
    if (
      !ae.includes('gzip') ||
      req.path.startsWith('/api/') ||
      req.path.includes('/files/') ||
      Boolean(req.header('range'))
    ) {
      next();
      return;
    }

    const chunks: Buffer[] = [];
    let decided = false;
    let compressing = false;

    const origWrite = res.write.bind(res);
    const origEnd = res.end.bind(res);
    const origSetHeader = res.setHeader.bind(res);

    const shouldCompress = (): boolean => {
      if (res.headersSent) return false;
      if (res.statusCode < 200 || res.statusCode >= 300 || res.statusCode === 204) return false;
      if (res.getHeader('Content-Encoding')) return false;
      const ct = String(res.getHeader('Content-Type') || '');
      return COMPRESSIBLE_CT_RE.test(ct);
    };

    const ensureDecided = () => {
      if (decided) return;
      decided = true;
      compressing = shouldCompress();
      if (compressing) {
        res.removeHeader('Content-Length');
        origSetHeader('Vary', 'Accept-Encoding');
      }
    };

    res.write = ((chunk: unknown, encoding?: unknown, cb?: unknown) => {
      ensureDecided();
      if (!compressing) {
        return origWrite(chunk as Buffer, encoding as BufferEncoding, cb as () => void);
      }
      if (chunk !== undefined && chunk !== null) {
        chunks.push(
          Buffer.isBuffer(chunk)
            ? chunk
            : Buffer.from(String(chunk), typeof encoding === 'string' ? (encoding as BufferEncoding) : 'utf8')
        );
      }
      if (typeof encoding === 'function') encoding();
      else if (typeof cb === 'function') cb();
      return true;
    }) as typeof res.write;

    res.end = ((chunk?: unknown, encoding?: unknown, cb?: unknown) => {
      ensureDecided();
      if (!compressing) {
        return origEnd(chunk as Buffer, encoding as BufferEncoding, cb as () => void);
      }
      if (chunk !== undefined && chunk !== null && typeof chunk !== 'function') {
        chunks.push(
          Buffer.isBuffer(chunk)
            ? chunk
            : Buffer.from(String(chunk), typeof encoding === 'string' ? (encoding as BufferEncoding) : 'utf8')
        );
      }
      const endCb = (
        typeof chunk === 'function'
          ? chunk
          : typeof encoding === 'function'
            ? encoding
            : typeof cb === 'function'
              ? cb
              : undefined
      ) as (() => void) | undefined;
      const raw = Buffer.concat(chunks);
      if (raw.length < 1024) {
        origSetHeader('Content-Length', String(raw.length));
        return endCb ? origEnd(raw, endCb) : origEnd(raw);
      }
      const gz = zlib.gzipSync(raw, { level: 5 });
      origSetHeader('Content-Encoding', 'gzip');
      origSetHeader('Content-Length', String(gz.length));
      if (req.method === 'HEAD') {
        return endCb ? origEnd(endCb) : origEnd();
      }
      return endCb ? origEnd(gz, endCb) : origEnd(gz);
    }) as typeof res.end;

    next();
  };
}

async function startServer() {
  const app = createApiApp();
  app.use(createAssetGzipMiddleware());

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(
      express.static(distDir, {
        index: false,
        maxAge: '1h',
        setHeaders: (res, filePath) => {
          if (filePath.includes(`${path.sep}assets${path.sep}`)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          } else if (filePath.endsWith(`${path.sep}index.html`)) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          }
        },
      })
    );
    app.get('/assets/*', (_req, res) => {
      res.status(404).type('text/plain').send('Asset not found');
    });
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const httpServer = app.listen(PORT, '0.0.0.0', () => {
    console.log(`KikuForm server listening on http://localhost:${PORT}`);
  });
  attachCollabWebSocketServer(httpServer);
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});

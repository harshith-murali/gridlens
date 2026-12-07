import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { defineConfig, loadEnv, type Connect, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

// In `npm run dev` and `npm run preview`, serve the /api/* routes (Vercel functions once deployed) from Vite's own server.
function localApi(): Plugin {
  const handler: Connect.NextHandleFunction = async (req, res, next) => {
    const name = req.url?.match(/^\/api\/([\w-]+)(?:\?|$)/)?.[1];
    const file = name && resolve(`api/${name}.mjs`);
    if (!file || !existsSync(file)) return next();
    try {
      const route = await import(/* @vite-ignore */ pathToFileURL(file).href);
      await route.default(req, res);
    } catch (error) {
      next(error);
    }
  };
  // Only the database settings are read from .env; values already set in the shell win.
  const start = (server: { config: { mode: string }; middlewares: Connect.Server }) => {
    Object.assign(process.env, loadEnv(server.config.mode, process.cwd(), 'MONGODB_'));
    server.middlewares.use(handler);
  };
  return { name: 'gridlens-local-api', configureServer: start, configurePreviewServer: start };
}

export default defineConfig({ plugins: [react(), localApi()] });

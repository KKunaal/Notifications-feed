import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

// Serves the same /api handlers as production while `npm run dev` runs.
function api(): Plugin {
  return {
    name: 'currencycloud-api',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (!req.url?.startsWith('/api/')) return next();
        try {
          const { route } = await server.ssrLoadModule('/server/router.js');
          await route(req, res);
        } catch (error) {
          next(error);
        }
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), api()],
});

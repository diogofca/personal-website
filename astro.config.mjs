import { defineConfig } from 'astro/config';

function addLocalRoutes(server) {
  server.middlewares.use((request, _response, next) => {
    const article = request.url?.match(/^\/(en|pt)\/writing\/[a-z0-9-]+\/?(\?.*)?$/);
    if (article) request.url = `/${article[1]}/writing/${article[2] ?? ''}`;
    if (request.url === '/control' || request.url === '/control/') request.url = '/control/index.html';
    next();
  });
}

export default defineConfig({
  trailingSlash: 'always',
  server: { host: '127.0.0.1', port: 4321 },
  devToolbar: { enabled: false },
  vite: {
    plugins: [{
      name: 'local-content-routes',
      configureServer: addLocalRoutes,
    }],
  },
});

import { createRequire } from 'node:module';
import { Router } from 'express';
import { openApi } from '../openapi.js';

const resolve = createRequire(import.meta.url).resolve;

export function createDocumentationRouter(): Router {
  const router = Router();
  router.get('/openapi.json', (_request, response) => response.json(openApi));
  router.get('/docs/swagger-ui.css', (_request, response) => {
    response.sendFile(resolve('swagger-ui-dist/swagger-ui.css'));
  });
  router.get('/docs/swagger-ui-bundle.js', (_request, response) => {
    response.sendFile(resolve('swagger-ui-dist/swagger-ui-bundle.js'));
  });
  router.get('/docs', (_request, response) => {
    response.type('html').send(`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>EV Ferry API</title>
  <link rel="stylesheet" href="/docs/swagger-ui.css">
</head>
<body>
  <div id="swagger-ui"></div>
  <script src="/docs/swagger-ui-bundle.js"></script>
  <script>SwaggerUIBundle({ url: '/openapi.json', dom_id: '#swagger-ui', validatorUrl: null });</script>
</body>
</html>`);
  });
  return router;
}

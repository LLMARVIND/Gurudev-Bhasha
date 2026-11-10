import express from 'express';

/** @returns {import('connect').NextHandleFunction} */
export function createExpressConnectMiddleware(...middleware) {
  const app = express();
  app.disable('x-powered-by');
  app.use(...middleware);
  app.use((error, _req, res, _next) => {
    if (res.headersSent) return;
    const status = Number.isInteger(error?.statusCode) ? error.statusCode
      : Number.isInteger(error?.status) ? error.status
        : 500;
    res.status(status >= 400 && status < 600 ? status : 500).json({
      error: 'The API request could not be completed.',
    });
  });
  return (req, res, next) => app(req, res, next);
}

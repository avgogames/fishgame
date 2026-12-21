export class HttpError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function notFound(req, res, next) {
  next(new HttpError(404, 'not_found', 'route not found'));
}

// eslint-disable-next-line no-unused-vars
export function errorHandler(err, req, res, next) {
  if (err.type === 'entity.too.large') err = new HttpError(413, 'payload_too_large', 'request body too large');
  if (err.type === 'entity.parse.failed') err = new HttpError(400, 'invalid_json', 'malformed JSON');
  const status = err.status ?? 500;
  if (status >= 500) console.error(err);
  res.status(status).json({
    error: {
      code: err.code ?? 'internal_error',
      message: status >= 500 ? 'something went wrong' : err.message,
    },
  });
}

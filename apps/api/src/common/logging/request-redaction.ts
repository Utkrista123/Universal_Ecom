const sensitiveFieldNames = [
  'password',
  'token',
  'refreshToken',
  'secret',
  'apiKey',
  'confirmationToken',
  'cartToken',
  'tokenHash',
];

export const requestLogRedaction = {
  paths: [
    'req.headers.authorization',
    'req.headers.cookie',
    'req.headers["x-cart-token"]',
    'req.headers["x-order-token"]',
    'req.headers["idempotency-key"]',
    'req.headers["x-store-key"]',
    'res.headers["set-cookie"]',
    ...sensitiveFieldNames.flatMap((field) => [
      field,
      `*.${field}`,
      `*.*.${field}`,
      `*.*.*.${field}`,
      `*.*.*.*.${field}`,
    ]),
  ],
  censor: '[REDACTED]',
};

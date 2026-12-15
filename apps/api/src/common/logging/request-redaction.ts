const sensitiveFieldNames = ['password', 'token', 'refreshToken', 'secret', 'apiKey'];

export const requestLogRedaction = {
  paths: [
    'req.headers.authorization',
    'req.headers.cookie',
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

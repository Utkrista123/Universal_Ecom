# OpenAPI

The OpenAPI document and interactive Swagger UI are configured here. In development they are served at `/v1/docs` and `/v1/docs-json`; production requires `DOCS_ENABLED=true` to expose them. Swagger reads Zod's Standard JSON Schema metadata through Nest's built-in converter.

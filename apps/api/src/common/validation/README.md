# Request validation

Use the schema helpers with Nest's Standard Schema support on request body, query, and parameter decorators.
Every object schema must reject unknown fields by using `strictObject`.
Use `trimmedString` to trim text and set a maximum length before accepting it.

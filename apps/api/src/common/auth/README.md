PasswordService hashes passwords with Argon2id and checks credentials without exposing hash details.
Password policy is centralized so registration and login can share the same rules.
AccessTokenService issues separate customer and staff JWTs with separate secrets and audiences.
Refresh-token helpers generate opaque tokens and store only peppered HMAC hashes.
These utilities do not add routes, guards, cookies, or authentication flows.
Treat all hashes, tokens, peppers, and signing secrets as sensitive values.

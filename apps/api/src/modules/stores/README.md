Store keys let storefronts identify the store they are calling.
The plain key is shown only when it is created.
The database stores its SHA-256 hash and a short display prefix.
Keys use a random value and can later be revoked.
The resolver reads only a SHA-256 hash and joins the active key to its store and settings on every request. Key revocation and store suspension therefore apply on the next request. Shared-invalidation caching is deferred to Phase 11.
Every controller route must declare one route scope before the app can start.

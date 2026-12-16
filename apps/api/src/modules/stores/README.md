Store keys let storefronts identify the store they are calling.
The plain key is shown only when it is created.
The database stores its SHA-256 hash and a short display prefix.
Keys use a random value and can later be revoked.
The resolver reads only a hash and places the verified store in request context.
Its positive-result cache is local to one API process and has a short TTL.
Every controller route must declare one route scope before the app can start.

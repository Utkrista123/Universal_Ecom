Each request gets its own tenant context using Node's AsyncLocalStorage.
The store resolver fills that context after checking the X-Store-Key header.
Every controller route declares whether it is global, storefront, staff, or platform.
The app checks route scopes at startup and denies routes without one.

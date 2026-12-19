# Customer authentication

This module owns store-scoped customer registration, login, refresh-token rotation, logout, and password changes. Session tokens are issued by `SessionService`; password and token cryptography comes from the shared auth helpers. Requests use the ambient tenant database after `RouteScopeGuard` resolves the store.

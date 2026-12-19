# Customer account

This module exposes the authenticated customer's own profile. It gets the customer ID from `AuthContextService`, which is populated only after the customer access token and store-owned session pass the global auth guard.

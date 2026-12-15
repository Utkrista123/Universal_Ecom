# HTTP error formatting

The global exception filter turns application errors into the shared API error response.
It keeps internal details and stack traces out of client responses.
Unexpected errors are logged on the server with the request ID.

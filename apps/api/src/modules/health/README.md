# Health endpoints

This module contains endpoints used to check whether the API process is alive and ready.
The liveness check only confirms that the process responds. The readiness check also runs a short `SELECT 1` query through Prisma, so it reports whether the required database is available.

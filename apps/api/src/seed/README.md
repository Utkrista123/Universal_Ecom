`pnpm db:seed` creates Store A and Store B for local demos.
It is idempotent and stores only demo key hashes and display prefixes.
The command runs only in development or test when DATABASE_URL uses localhost.
The printed key prefixes are safe to use for identifying the demo records.

// The database handle type, kept in its own module so repos can depend on it without importing
// the connection code (which imports settings, which the repos also use).

export type DB = import('better-sqlite3').Database

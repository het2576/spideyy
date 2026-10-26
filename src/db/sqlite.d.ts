// Minimal ambient types for better-sqlite3.
//
// better-sqlite3 ships no .d.ts of its own and the PRD's dependency list does not name
// @types/better-sqlite3, so rather than add a dependency the PRD did not ask for we declare the
// small surface we actually use. Row shapes are still typed at every call site through the
// `prepare<Row>()` generic. Swapping in the official @types package later changes nothing else.
//
// This file is a deliberate extra beyond the PRD file list; see the M3 summary.

declare module 'better-sqlite3' {
  export type RunResult = { changes: number; lastInsertRowid: number | bigint }

  export interface Statement<Row = unknown> {
    run(...params: unknown[]): RunResult
    get(...params: unknown[]): Row | undefined
    all(...params: unknown[]): Row[]
    iterate(...params: unknown[]): IterableIterator<Row>
    pluck(toggle?: boolean): Statement<unknown>
    raw(toggle?: boolean): Statement<unknown[]>
    columns(): { name: string; column: string | null; table: string | null; type: string | null }[]
    bind(...params: unknown[]): Statement<Row>
  }

  export interface DatabaseOptions {
    readonly?: boolean
    fileMustExist?: boolean
    timeout?: number
    verbose?: (message?: unknown, ...additionalArgs: unknown[]) => void
    nativeBinding?: string
  }

  export interface Database {
    prepare<Row = unknown>(source: string): Statement<Row>
    exec(source: string): this
    pragma(source: string, options?: { simple?: boolean }): unknown
    transaction<Args extends unknown[], R>(fn: (...args: Args) => R): ((...args: Args) => R) & {
      deferred: (...args: Args) => R
      immediate: (...args: Args) => R
      exclusive: (...args: Args) => R
    }
    function(name: string, options: unknown, fn: (...args: unknown[]) => unknown): this
    close(): this
    open(): this
    defaultSafeIntegers(toggle?: boolean): this
    loadExtension(path: string): this
    readonly: boolean
    readonly name: string
    readonly open: boolean
    readonly memory: boolean
    readonly inTransaction: boolean
  }

  export interface DatabaseConstructor {
    new (filename: string | Buffer, options?: DatabaseOptions): Database
    (filename: string | Buffer, options?: DatabaseOptions): Database
  }

  const Database: DatabaseConstructor
  export default Database
}

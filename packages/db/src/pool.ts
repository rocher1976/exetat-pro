import pg from "pg";

export type Db = pg.Pool;
export type Tx = pg.ClientBase;

export function createPool(url: string, max = 10): Db {
  return new pg.Pool({ connectionString: url, max, statement_timeout: 15_000 });
}

export interface RequestContext {
  userId: string | null;
  orgId: string | null;
}

/**
 * Run `fn` in a transaction whose RLS context is `ctx`.
 * Settings are transaction-local (set_config(..., true)), so a pooled connection
 * can never leak one tenant's context into another request.
 */
export async function withContext<T>(db: Db, ctx: RequestContext, fn: (tx: Tx) => Promise<T>): Promise<T> {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT set_config('app.user_id', $1, true), set_config('app.org_id', $2, true)", [
      ctx.userId ?? "",
      ctx.orgId ?? "",
    ]);
    const out = await fn(client);
    await client.query("COMMIT");
    return out;
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

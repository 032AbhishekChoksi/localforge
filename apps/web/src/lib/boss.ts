import { PgBoss } from "pg-boss";

let bossPromise: Promise<PgBoss> | null = null;

export async function getBoss(): Promise<PgBoss> {
  if (!bossPromise) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL is not configured");
    const instance = new PgBoss(url);
    instance.on("error", (err) => {
      console.error("[web] pg-boss error:", err instanceof Error ? err.message : err);
    });
    bossPromise = (async () => {
      await instance.start();
      await instance.createQueue("agent.run");
      return instance;
    })();
  }
  return bossPromise;
}

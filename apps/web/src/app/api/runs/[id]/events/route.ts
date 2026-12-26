import { and, asc, eq, gt } from "drizzle-orm";
import { projects, runEvents, runs } from "@localforge/db";
import { getDb } from "@/lib/db";
import { requireUser } from "@/lib/security";

export const dynamic = "force-dynamic";

const TERMINAL = new Set(["succeeded", "failed", "cancelled"]);

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireUser(req);
  if ("response" in auth) return auth.response;

  const { id: runId } = await context.params;
  const [found] = await getDb()
    .select({ run: runs })
    .from(runs)
    .innerJoin(projects, eq(runs.projectId, projects.id))
    .where(and(eq(runs.id, runId), eq(projects.ownerId, auth.user.id)))
    .limit(1);

  if (!found) {
    return new Response(JSON.stringify({ error: "Run not found" }), {
      status: 404,
      headers: { "content-type": "application/json" },
    });
  }

  const lastEventIdHeader = req.headers.get("last-event-id");
  const url = new URL(req.url);
  const querySince = url.searchParams.get("afterSeq");
  const rawAfter = lastEventIdHeader ?? querySince;
  let lastSeq = rawAfter !== null && Number.isFinite(Number(rawAfter)) ? Number(rawAfter) : -1;

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (chunk: string) => {
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          // stream closed
        }
      };

      const deadline = Date.now() + 20 * 60_000;
      while (!req.signal.aborted && Date.now() < deadline) {
        const events = await getDb()
          .select()
          .from(runEvents)
          .where(and(eq(runEvents.runId, runId), gt(runEvents.seq, lastSeq)))
          .orderBy(asc(runEvents.seq));

        for (const ev of events) {
          lastSeq = ev.seq;
          const payload = {
            id: ev.id,
            runId: ev.runId,
            seq: ev.seq,
            type: ev.type,
            payload: ev.payload,
            createdAt: ev.createdAt.toISOString(),
          };
          send(`id: ${ev.seq}\nevent: ${ev.type}\ndata: ${JSON.stringify(payload)}\n\n`);
        }

        const [latestRun] = await getDb()
          .select({ status: runs.status })
          .from(runs)
          .where(eq(runs.id, runId))
          .limit(1);

        if (!latestRun || TERMINAL.has(latestRun.status)) {
          break;
        }

        send(": keepalive\n\n");
        await new Promise((resolve) => setTimeout(resolve, 1_000));
      }

      try {
        controller.close();
      } catch {
        // already closed
      }
    },
  });

  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    },
  });
}

import { NextResponse } from "next/server";
import { and, asc, desc, eq } from "drizzle-orm";
import { chats, messages, projects, providers, runs } from "@localforge/db";
import { DEFAULT_AGENT_LIMITS, sendMessageInputSchema } from "@localforge/shared";
import { generateDnsId } from "@localforge/shared/crypto";
import { getBoss } from "@/lib/boss";
import { getDb } from "@/lib/db";
import { guardMutation, requireUser } from "@/lib/security";

export const dynamic = "force-dynamic";

async function findOwnedChat(chatId: string, userId: string) {
  const [row] = await getDb()
    .select({ chat: chats, ownerId: projects.ownerId })
    .from(chats)
    .innerJoin(projects, eq(chats.projectId, projects.id))
    .where(and(eq(chats.id, chatId), eq(projects.ownerId, userId)))
    .limit(1);
  return row?.chat ?? null;
}

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireUser(req);
  if ("response" in auth) return auth.response;

  const { id } = await context.params;
  const chat = await findOwnedChat(id, auth.user.id);
  if (!chat) return NextResponse.json({ error: "Chat not found" }, { status: 404 });

  const [msgRows, runRows] = await Promise.all([
    getDb().select().from(messages).where(eq(messages.chatId, chat.id)).orderBy(asc(messages.createdAt)),
    getDb().select().from(runs).where(eq(runs.chatId, chat.id)).orderBy(desc(runs.createdAt)).limit(20),
  ]);

  return NextResponse.json({ chat, messages: msgRows, runs: runRows });
}

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const blocked = guardMutation(req, "messages:send", 30, 60_000);
  if (blocked) return blocked;

  const auth = await requireUser(req);
  if ("response" in auth) return auth.response;

  const { id } = await context.params;
  const chat = await findOwnedChat(id, auth.user.id);
  if (!chat) return NextResponse.json({ error: "Chat not found" }, { status: 404 });

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const parsed = sendMessageInputSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
  }

  const db = getDb();
  const [activeProvider] = await db
    .select({ defaultTokenLimit: providers.defaultTokenLimit })
    .from(providers)
    .where(eq(providers.isActive, true))
    .limit(1);

  if (parsed.data.mode && parsed.data.mode !== chat.mode) {
    await db
      .update(chats)
      .set({ mode: parsed.data.mode, updatedAt: new Date() })
      .where(eq(chats.id, chat.id));
  }

  const msgId = generateDnsId("msg");
  const runId = generateDnsId("run");

  await db.insert(messages).values({
    id: msgId,
    chatId: chat.id,
    role: "user",
    contentJson: { text: parsed.data.content },
    attachments: parsed.data.attachments ?? [],
  });

  await db.insert(runs).values({
    id: runId,
    chatId: chat.id,
    projectId: chat.projectId,
    status: "queued",
    limits: {
      maxToolCalls: DEFAULT_AGENT_LIMITS.maxToolCalls,
      maxDurationSeconds: DEFAULT_AGENT_LIMITS.maxDurationSeconds,
      maxFixAttempts: DEFAULT_AGENT_LIMITS.maxFixAttempts,
      maxTokens: activeProvider?.defaultTokenLimit ?? 100_000,
    },
    tokenUsage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
  });

  const boss = await getBoss();
  // One active run per project; queue later messages in pg-boss
  await boss.send("agent.run", { runId }, { singletonKey: chat.projectId });

  return NextResponse.json({ messageId: msgId, runId }, { status: 202 });
}

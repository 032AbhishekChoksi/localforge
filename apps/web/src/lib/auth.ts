import { betterAuth } from "better-auth";
import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { schema } from "@localforge/db";
import { getDb } from "./db";

function getTrustedOrigins(): string[] {
  const origins = new Set<string>();
  const appUrl = process.env.APP_URL;
  if (appUrl) {
    try {
      const parsed = new URL(appUrl);
      origins.add(parsed.origin);
      const port = parsed.port ? `:${parsed.port}` : "";
      origins.add(`${parsed.protocol}//localhost${port}`);
      origins.add(`${parsed.protocol}//app.localhost${port}`);
    } catch {
      // ignore invalid URL
    }
  } else {
    origins.add("http://app.localhost:8080");
    origins.add("http://localhost:8080");
  }
  return Array.from(origins);
}

let cachedAuth: ReturnType<typeof createAuthInstance> | null = null;

function createAuthInstance() {
  const secret = process.env.BETTER_AUTH_SECRET;
  if (!secret || secret.length < 16) {
    throw new Error("BETTER_AUTH_SECRET is required and must be at least 16 characters");
  }
  const baseURL = process.env.APP_URL ?? "http://app.localhost:8080";
  const isSecure = baseURL.startsWith("https://");

  return betterAuth({
    secret,
    baseURL,
    trustedOrigins: getTrustedOrigins(),
    database: drizzleAdapter(getDb(), {
      provider: "pg",
      schema: {
        user: schema.user,
        session: schema.session,
        account: schema.account,
        verification: schema.verification,
      },
    }),
    emailAndPassword: {
      enabled: true,
      // Public signup is permanently closed; registration goes through POST /api/auth/register
      // which enforces first-user-as-admin or a valid unused invite token.
      disableSignUp: true,
      minPasswordLength: 10,
      maxPasswordLength: 128,
    },
    user: {
      additionalFields: {
        role: {
          type: "string",
          required: false,
          defaultValue: "user",
          input: false,
        },
      },
    },
    advanced: {
      useSecureCookies: isSecure,
      defaultCookieAttributes: {
        httpOnly: true,
        sameSite: "lax",
      },
    },
  });
}

export function getAuth() {
  if (!cachedAuth) {
    cachedAuth = createAuthInstance();
  }
  return cachedAuth;
}

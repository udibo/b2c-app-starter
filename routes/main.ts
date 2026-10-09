import { Hono } from "hono";
import type { RouteLoaderArgs } from "@udibo/juniper";
import type { AppEnv } from "@udibo/juniper/server";
import { getEnv } from "@udibo/juniper/utils/env";
import { requestLogger } from "@udibo/oauth2/hono/log";

import type { AppSettings } from "@/components/app-context.tsx";
import {
  readSessionForPage,
  sessionPageContext,
} from "@/oauth2/session-page.ts";

const app = new Hono<AppEnv>();

app.use(requestLogger());
app.use(readSessionForPage);

export default app;

export function loader({ context }: RouteLoaderArgs): AppSettings {
  return {
    session: context.get(sessionPageContext),
    isDevelopment: getEnv("APP_ENV") === "development",
  };
}

import { redirect } from "react-router";
import type { RouteLoaderArgs } from "@udibo/juniper";
import { carriesSession } from "@/auth-navigation.ts";
import { accountLinks } from "@/udibo/account-links.ts";
import type { LandingData } from "./index.tsx";
export function loader({ request }: RouteLoaderArgs): LandingData {
  if (carriesSession(request)) throw redirect("/notes");
  return { signUp: accountLinks().signUp };
}

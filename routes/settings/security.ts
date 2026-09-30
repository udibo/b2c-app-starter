import { accountLinks } from "@/udibo/account-links.ts";
import type { SecurityData } from "./security.tsx";
export function loader(): SecurityData {
  const { security, connectedApps } = accountLinks();
  return { security, connectedApps };
}

import { accountLinks } from "@/udibo/account-links.ts";
import type { ProfileData } from "./index.tsx";
export function loader(): ProfileData {
  return { verifyEmail: accountLinks().verifyEmail };
}

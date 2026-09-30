import { createContext, useContext } from "react";
import type { Resource } from "@/components/use-resource.ts";
export interface Profile {
  subject: string;
  username: string | null;
  name: string | null;
  email: string | null;
  emailVerified: boolean;
  permissions: string[];
}
export const AccountContext = createContext<Resource<Profile> | null>(null);
export function useAccount(): Resource<Profile> {
  const account = useContext(AccountContext);
  if (!account) throw new Error("Account pages require AppShell");
  return account;
}

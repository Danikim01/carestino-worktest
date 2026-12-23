import { cookies } from "next/headers";
import { z } from "zod";
import type { Role } from "../lib/db.ts";

export const roleSchema = z.enum(["agent", "manager"]);

export async function readRole(): Promise<Role> {
  return roleSchema.safeParse((await cookies()).get("role")?.value).data ?? "agent";
}

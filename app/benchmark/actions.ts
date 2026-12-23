"use server";

import { revalidatePath } from "next/cache";
import { refreshBenchmark } from "./store.ts";

export async function startBenchmark(): Promise<{ error: string }> {
  try {
    await refreshBenchmark();
  } catch (error) {
    console.error(error);
    return { error: "No pudimos correr el benchmark. Probá de nuevo." };
  }
  revalidatePath("/benchmark");
  return { error: "" };
}

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { PHOTO_NAME } from "../../input.ts";

const CONTENT_TYPES: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
};

export async function GET(_request: Request, { params }: { params: Promise<{ name: string }> }) {
  const { name } = await params;
  const extension = PHOTO_NAME.exec(name)?.[1];
  if (extension) {
    for (const read of [() => readFile(join("data/uploads", name)), () => readFile(join("data/fotos", name))]) {
      try {
        return new Response(await read(), {
          headers: { "Content-Type": CONTENT_TYPES[extension], "X-Content-Type-Options": "nosniff" },
        });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
    }
  }
  return new Response("No encontrada", { status: 404 });
}

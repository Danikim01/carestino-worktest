import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { hasPhoto } from "../../../lib/db.ts";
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
    const folders = (await hasPhoto(name)) ? ["data/uploads", "data/fotos"] : ["data/fotos"];
    for (const folder of folders) {
      try {
        return new Response(await readFile(join(folder, name)), {
          headers: { "Content-Type": CONTENT_TYPES[extension], "X-Content-Type-Options": "nosniff" },
        });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
    }
  }
  return new Response("No encontrada", { status: 404 });
}

import { z } from "zod";

export const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
export const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export const PHOTO_NAME = /^[A-Za-z0-9_-]+\.(jpg|jpeg|png|webp)$/;
export const PHOTO_TYPE_ERROR = "La foto tiene que ser JPG, PNG o WebP.";
export const PHOTO_SIZE_ERROR = "La foto no puede pesar más de 5 MB.";

const field = (form: FormData, name: string) => {
  const value = form.get(name);
  return typeof value === "string" ? value.trim() : "";
};

const messageSchema = z.object({
  customer: z.string().min(1, "Escribí tu nombre.").max(80, "El nombre es demasiado largo."),
  text: z.string().min(1, "Escribí tu mensaje.").max(2000, "El mensaje no puede superar los 2000 caracteres."),
});

export const replySchema = z
  .string()
  .trim()
  .min(1, "La respuesta no puede estar vacía.")
  .max(3000, "La respuesta no puede superar los 3000 caracteres.");

export const reasonSchema = z
  .string()
  .trim()
  .min(1, "Escribí el motivo.")
  .max(500, "El motivo no puede superar los 500 caracteres.");

const isRealDateTime = (value: string) => {
  const date = new Date(`${value.replace(" ", "T")}Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 16).replace("T", " ") === value;
};

const orderSchema = z.object({
  product: z
    .string()
    .max(100, "El nombre del producto es demasiado largo.")
    .transform((value) => value || null),
  price: z
    .string()
    .regex(/^(\d{1,9}(\.\d{1,2})?)?$/, "El precio tiene que ser un número, sin puntos de miles.")
    .transform((value) => (value ? Number(value) : null)),
  deliveredAt: z
    .string()
    .transform((value) => value.replace("T", " "))
    .refine((value) => !value || isRealDateTime(value), "La fecha de entrega no es válida.")
    .transform((value) => value || null),
});

export const parseMessage = (form: FormData) =>
  messageSchema.safeParse({ customer: field(form, "customer"), text: field(form, "text") });

export const parseOrder = (form: FormData) =>
  orderSchema.safeParse({
    product: field(form, "product"),
    price: field(form, "price"),
    deliveredAt: field(form, "deliveredAt"),
  });

function sniffType(bytes: Uint8Array): (typeof PHOTO_TYPES)[number] | null {
  const matches = (offset: number, signature: number[]) =>
    signature.every((byte, index) => bytes[offset + index] === byte);
  if (matches(0, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (matches(0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (matches(0, [0x52, 0x49, 0x46, 0x46]) && matches(8, [0x57, 0x45, 0x42, 0x50])) return "image/webp";
  return null;
}

export async function readPhoto(value: FormDataEntryValue | null) {
  if (!value || typeof value === "string" || value.size === 0) return { success: true as const, photo: null };
  if (value.size > MAX_PHOTO_BYTES) return { success: false as const, error: PHOTO_SIZE_ERROR };
  const bytes = new Uint8Array(await value.arrayBuffer());
  const mediaType = sniffType(bytes);
  if (!mediaType) return { success: false as const, error: PHOTO_TYPE_ERROR };
  return { success: true as const, photo: { bytes, mediaType } };
}

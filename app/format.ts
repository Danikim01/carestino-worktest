export function formatDate(value: string): string {
  const [day, time] = value.split(" ");
  const [, month, date] = day.split("-");
  return `${date}/${month}${time ? ` ${time}` : ""}`;
}

export const photoUrl = (photo: string) => `/fotos/${encodeURIComponent(photo.split("/").pop() ?? "")}`;

export const STATUS_LABELS = {
  open: "Abierto",
  awaiting_approval: "Esperando aprobación",
  resolved: "Resuelto",
} as const;

export function formatDate(value: string): string {
  const [day, time] = value.split(" ");
  const [, month, date] = day.split("-");
  return `${date}/${month}${time ? ` ${time}` : ""}`;
}

export const photoUrl = (photo: string) => `/fotos/${encodeURIComponent(photo.split("/").pop() ?? "")}`;

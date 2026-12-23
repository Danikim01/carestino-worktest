import { notFound } from "next/navigation";
import { connection } from "next/server";
import { getCase } from "../../../lib/db.ts";
import { AutoRefresh } from "../../auto-refresh.tsx";
import { customerView } from "../../customer-view.ts";
import { Chat } from "../chat.tsx";

export default async function CasePage({ params }: { params: Promise<{ id: string }> }) {
  await connection();
  const found = await getCase((await params).id);
  if (!found) notFound();

  return (
    <div className="chat-page">
      <h1>Tu caso</h1>
      <p className="muted">Guardá este enlace: acá vas a ver nuestra respuesta.</p>
      <Chat caseId={found.id} view={customerView(found)} />
      <AutoRefresh />
    </div>
  );
}

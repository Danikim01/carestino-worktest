"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { emptyInbox, loadAllExamples } from "../actions.ts";
import type { Result } from "../actions.ts";

export function InboxTools({ total }: { total: number }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [running, setRunning] = useState("");
  const [error, setError] = useState("");

  function run(label: string, action: () => Promise<Result>) {
    setError("");
    setRunning(label);
    startTransition(async () => {
      try {
        const result = await action();
        if (!result.ok) setError(result.error);
      } catch {
        setError("Algo falló. Actualizá la bandeja y probá de nuevo.");
      }
    });
  }

  return (
    <div className="tools">
      <div className="row">
        <button type="button" disabled={pending} onClick={() => run("Cargando los 12 ejemplos...", loadAllExamples)}>
          Cargar los 12 ejemplos
        </button>
        <button type="button" className="secondary" onClick={() => router.refresh()}>
          Actualizar
        </button>
        <button
          type="button"
          className="danger"
          disabled={pending || total === 0}
          onClick={() => {
            if (confirm("Se van a borrar todos los casos y mensajes. ¿Vaciar la bandeja?"))
              run("Vaciando la bandeja...", emptyInbox);
          }}
        >
          Vaciar bandeja
        </button>
      </div>
      <div aria-live="polite">
        {pending && (
          <p className="progress-note">
            {running}
            <progress aria-label={running} />
          </p>
        )}
        {error && <p className="error">{error}</p>}
      </div>
    </div>
  );
}

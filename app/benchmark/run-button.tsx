"use client";

import { useState, useTransition } from "react";
import { startBenchmark } from "./actions.ts";

export function RunButton({ again }: { again: boolean }) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState("");

  function run() {
    setError("");
    startTransition(async () => {
      try {
        setError((await startBenchmark()).error);
      } catch {
        setError("No pudimos correr el benchmark. Revisá tu conexión y probá de nuevo.");
      }
    });
  }

  return (
    <div aria-live="polite">
      <button type="button" disabled={pending} onClick={run}>
        {pending ? "Corriendo..." : again ? "Volver a correr" : "Correr benchmark"}
      </button>
      {pending && (
        <p>
          Analizando los casos con la IA. Puede tardar un minuto.
          <progress aria-label="Corriendo el benchmark" />
        </p>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

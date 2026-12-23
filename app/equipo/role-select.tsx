"use client";

import { useState, useTransition } from "react";
import { changeRole } from "../actions.ts";

export function RoleSelect({ role }: { role: string }) {
  const [value, setValue] = useState(role);
  const [pending, startTransition] = useTransition();
  return (
    <label className="role">
      Estás como
      <select
        value={value}
        disabled={pending}
        onChange={(event) => {
          const next = event.target.value;
          setValue(next);
          startTransition(() => changeRole(next));
        }}
      >
        <option value="agent">Atención</option>
        <option value="manager">Persona encargada</option>
      </select>
    </label>
  );
}

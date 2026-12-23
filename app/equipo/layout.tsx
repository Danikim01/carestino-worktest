import type { ReactNode } from "react";
import { readRole } from "../role.ts";
import { RoleSelect } from "./role-select.tsx";

export default async function TeamLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <div className="team-bar">
        <RoleSelect role={await readRole()} />
      </div>
      {children}
    </>
  );
}

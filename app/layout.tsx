import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "Reclamos Carestino",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="es-AR">
      <body>
        <header className="site-header">
          <strong>Reclamos Carestino</strong>
          <nav aria-label="Principal">
            <Link href="/">Cliente</Link>
            <Link href="/equipo">Equipo</Link>
            <Link href="/benchmark">Benchmark</Link>
          </nav>
        </header>
        <main>{children}</main>
      </body>
    </html>
  );
}

import Link from "next/link";

export default function NotFound() {
  return (
    <>
      <h1>No encontramos esta página</h1>
      <p>
        Revisá el enlace o <Link href="/">escribinos de nuevo</Link>.
      </p>
    </>
  );
}

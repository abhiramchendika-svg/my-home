import Link from "next/link";

/** Shown inside the signed-in shell (header and navigation stay available). */
export default function AppNotFound() {
  return (
    <div className="card empty">
      <h1>Not found</h1>
      <p>This page doesn&apos;t exist, or you don&apos;t have access to it.</p>
      <Link href="/" className="btn btn-primary">
        Go to your home screen
      </Link>
    </div>
  );
}

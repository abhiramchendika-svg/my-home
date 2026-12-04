import Link from "next/link";

export default function NotFound() {
  return (
    <main className="page">
      <div className="card empty">
        <h1>Not found</h1>
        <p>This page doesn&apos;t exist, or you don&apos;t have access to it.</p>
        <Link href="/" className="btn btn-primary">
          Go to your home screen
        </Link>
      </div>
    </main>
  );
}

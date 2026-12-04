"use client";

// Last-resort boundary for errors in the root layout. No error details are shown to users.
export default function GlobalError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="en-IN">
      <body style={{ fontFamily: "system-ui, sans-serif", padding: "2rem" }}>
        <h1>Something went wrong</h1>
        <p>Please try again. If the problem continues, contact your community office.</p>
        <button onClick={reset}>Try again</button>
      </body>
    </html>
  );
}

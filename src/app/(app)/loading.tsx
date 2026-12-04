export default function Loading() {
  return (
    <div role="status" aria-live="polite">
      <div className="spinner" />
      <p className="muted small" style={{ textAlign: "center" }}>
        Loading…
      </p>
    </div>
  );
}

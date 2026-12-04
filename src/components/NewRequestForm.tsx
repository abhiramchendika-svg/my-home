"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { MAX_FILES_PER_UPLOAD, VISIT_WINDOWS, VISIT_WINDOW_LABELS } from "@/lib/domain";
import { api, ApiError, newIdempotencyKey } from "./api";
import { Icon } from "./Icon";

type FieldErrors = Partial<Record<"categoryId" | "title" | "description" | "preferredDate" | "preferredWindow" | "photos", string>>;

export function NewRequestForm({
  categories,
  minDate,
  maxDate,
  maxMb,
  consentText,
  privacyNoticeUrl,
}: {
  categories: { id: string; name: string; description: string | null }[];
  minDate: string;
  maxDate: string;
  maxMb: number;
  consentText: string | null;
  privacyNoticeUrl: string | null;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [pending, setPending] = useState(false);
  const [category, setCategory] = useState("");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [photos, setPhotos] = useState<File[]>([]);
  // One key per submission attempt: a double-tap or a retry after a network error can't create a duplicate.
  const [submitKey] = useState(newIdempotencyKey);

  const done = {
    what: Boolean(category),
    describe: title.trim().length >= 5 && description.trim().length >= 10,
  };

  function pickFiles(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    setPhotos(files);
    let msg: string | undefined;
    if (files.length > MAX_FILES_PER_UPLOAD) msg = `Choose at most ${MAX_FILES_PER_UPLOAD} photos.`;
    else if (files.some((f) => f.size > maxMb * 1024 * 1024)) msg = `Each photo must be ${maxMb} MB or smaller.`;
    else if (files.some((f) => !["image/jpeg", "image/png", "image/webp"].includes(f.type))) msg = "Use JPEG, PNG or WebP photos.";
    setErrors((x) => ({ ...x, photos: msg }));
  }

  function validate(fd: FormData): FieldErrors {
    const fe: FieldErrors = {};
    if (!fd.get("categoryId")) fe.categoryId = "Choose what needs fixing.";
    if (String(fd.get("title") ?? "").trim().length < 5) fe.title = "Give it a short title (at least 5 characters).";
    if (String(fd.get("description") ?? "").trim().length < 10) fe.description = "Describe the problem (at least 10 characters).";
    if (!fd.get("preferredDate")) fe.preferredDate = "Choose a preferred date.";
    if (errors.photos) fe.photos = errors.photos;
    return fe;
  }

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (pending) return;
    const form = e.currentTarget;
    const fd = new FormData(form);
    const fe = validate(fd);
    setErrors(fe);
    if (Object.values(fe).some(Boolean)) {
      setError("Please fix the highlighted fields.");
      const first = Object.keys(fe)[0];
      form.querySelector<HTMLElement>(`[name="${first}"]`)?.focus();
      return;
    }
    setPending(true);
    setError(null);
    try {
      const res = await api<{ id: string }>("/api/requests", { form: fd, idempotencyKey: submitKey });
      router.push(`/requests/${res.id}?created=1`);
      router.refresh();
    } catch (err) {
      const fields: FieldErrors = {};
      if (err instanceof ApiError) for (const f of err.fields) fields[f.path as keyof FieldErrors] = f.message;
      setErrors(fields);
      setError((err as Error).message);
      setPending(false);
    }
  }

  const fieldError = (k: keyof FieldErrors) =>
    errors[k] ? (
      <p id={`${k}-err`} className="small" style={{ color: "var(--danger)", margin: "0.35rem 0 0" }}>
        {errors[k]}
      </p>
    ) : null;
  const invalid = (k: keyof FieldErrors) => ({ "aria-invalid": Boolean(errors[k]), "aria-describedby": errors[k] ? `${k}-err` : undefined });

  return (
    <form onSubmit={submit} noValidate>
      {error && (
        <div className="alert alert-error" role="alert">
          <Icon name="alert" />
          <div>{error}</div>
        </div>
      )}

      <div className={`form-step${done.what ? " complete" : ""}`}>
        <span className="step-num" aria-hidden>
          {done.what ? <Icon name="check" /> : 1}
        </span>
        <div>
          <h3 id="cat-h">Category</h3>
          <div className="tiles" role="radiogroup" aria-labelledby="cat-h" {...invalid("categoryId")}>
            {categories.map((c) => (
              <label key={c.id} className="tile" style={{ margin: 0 }}>
                <input type="radio" name="categoryId" value={c.id} checked={category === c.id} onChange={() => setCategory(c.id)} required />
                <span>
                  <b>{c.name}</b>
                  {c.description && <small>{c.description}</small>}
                </span>
              </label>
            ))}
          </div>
          {fieldError("categoryId")}
        </div>
      </div>

      <div className={`form-step${done.describe ? " complete" : ""}`}>
        <span className="step-num" aria-hidden>
          {done.describe ? <Icon name="check" /> : 2}
        </span>
        <div>
          <h3>Describe it</h3>
          <div className="field">
            <label htmlFor="title">Short title</label>
            <input id="title" name="title" type="text" maxLength={120} placeholder="e.g. Kitchen sink leaking" value={title} onChange={(e) => setTitle(e.target.value)} {...invalid("title")} />
            {fieldError("title")}
          </div>
          <div className="field" style={{ marginBottom: 0 }}>
            <label htmlFor="description">
              What&apos;s happening? <span className="hint">Where, since when, anything you&apos;ve tried</span>
            </label>
            <textarea id="description" name="description" maxLength={2000} value={description} onChange={(e) => setDescription(e.target.value)} {...invalid("description")} />
            <div className="spread">
              {fieldError("description") ?? <span />}
              <span className="hint num">{description.length}/2000</span>
            </div>
          </div>
        </div>
      </div>

      <div className="form-step complete">
        <span className="step-num" aria-hidden>
          3
        </span>
        <div>
          <h3>When can someone visit?</h3>
          <div className="field-row">
            <div className="field">
              <label htmlFor="preferredDate">Preferred date</label>
              <input id="preferredDate" name="preferredDate" type="date" min={minDate} max={maxDate} defaultValue={minDate} {...invalid("preferredDate")} />
              {fieldError("preferredDate")}
            </div>
            <div className="field">
              <label htmlFor="preferredWindow">Time window (IST)</label>
              <select id="preferredWindow" name="preferredWindow" defaultValue="MORNING" {...invalid("preferredWindow")}>
                {VISIT_WINDOWS.map((w) => (
                  <option key={w} value={w}>
                    {VISIT_WINDOW_LABELS[w]}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="field" style={{ marginBottom: 0 }}>
            <label htmlFor="accessNotes">
              Access notes <span className="hint">Optional: who&apos;ll be home, pets, gate instructions</span>
            </label>
            <input id="accessNotes" name="accessNotes" type="text" maxLength={300} />
          </div>
        </div>
      </div>

      <div className={`form-step${photos.length && !errors.photos ? " complete" : ""}`}>
        <span className="step-num" aria-hidden>
          {photos.length && !errors.photos ? <Icon name="check" /> : 4}
        </span>
        <div>
          <h3>Photos (optional)</h3>
          <label htmlFor="photos" className="hint" style={{ fontWeight: 450 }}>
            Up to {MAX_FILES_PER_UPLOAD} JPEG, PNG or WebP photos, {maxMb} MB each. A photo often saves a visit.
          </label>
          <input id="photos" name="photos" type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={pickFiles} {...invalid("photos")} />
          {fieldError("photos") ??
            (photos.length > 0 && (
              <p className="small muted" aria-live="polite" style={{ margin: "0.35rem 0 0" }}>
                {photos.length} photo{photos.length > 1 ? "s" : ""} selected
              </p>
            ))}
        </div>
      </div>

      <p className="small muted" style={{ marginTop: "0.5rem" }}>
        {consentText ?? "Your name, flat and these details are shared with the operations desk and, once assigned, the service provider."}{" "}
        {privacyNoticeUrl && (
          <a href={privacyNoticeUrl} target="_blank" rel="noreferrer">
            Privacy notice
          </a>
        )}
      </p>
      <button className="btn btn-primary btn-block" disabled={pending}>
        {pending ? (
          <>
            <span className="spin" aria-hidden /> Submitting…
          </>
        ) : (
          <>
            Submit request <Icon name="arrow" />
          </>
        )}
      </button>
    </form>
  );
}

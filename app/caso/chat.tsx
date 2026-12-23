"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import type { FormEvent } from "react";
import { POLICY_TOPICS, SAFETY_NOTICE, policyText } from "../../lib/domain.ts";
import { sendMessage } from "../actions.ts";
import type { CustomerView } from "../customer-view.ts";
import { formatDate, photoUrl } from "../format.ts";
import { MAX_PHOTO_BYTES, PHOTO_SIZE_ERROR, PHOTO_TYPES, PHOTO_TYPE_ERROR } from "../input.ts";

const emptyFields = { customer: "", text: "", product: "", price: "", deliveredAt: "" };

function Bubble({ message }: { message: CustomerView["messages"][number] }) {
  const own = message.author === "customer";
  return (
    <li className={own ? "bubble bubble-own" : "bubble bubble-team"}>
      <span className="bubble-author">{own ? "Vos" : "Equipo Carestino"}</span>
      <p>{message.text}</p>
      {message.photo && (
        <a href={photoUrl(message.photo)} target="_blank" rel="noreferrer">
          <img src={photoUrl(message.photo)} alt="Foto que mandaste (se abre en otra pestaña)" />
        </a>
      )}
      <time dateTime={message.sentAt}>{formatDate(message.sentAt)}</time>
    </li>
  );
}

export function Chat({ caseId, view }: { caseId?: string; view?: CustomerView }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [fields, setFields] = useState(emptyFields);
  const [photo, setPhoto] = useState<{ file: File; url: string } | null>(null);
  const [error, setError] = useState("");
  const [sending, setSending] = useState<{ text: string; url: string | null } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => () => void (photo && URL.revokeObjectURL(photo.url)), [photo]);

  const bind = (name: keyof typeof emptyFields) => ({
    name,
    value: fields[name],
    onChange: (event: { target: { value: string } }) => {
      const { value } = event.target;
      setFields((current) => ({ ...current, [name]: value }));
    },
  });

  function removePhoto() {
    setPhoto(null);
    if (fileInput.current) fileInput.current.value = "";
  }

  function choosePhoto(file: File | undefined) {
    setError("");
    if (!file) return removePhoto();
    const problem = !PHOTO_TYPES.some((type) => type === file.type)
      ? PHOTO_TYPE_ERROR
      : file.size > MAX_PHOTO_BYTES
        ? PHOTO_SIZE_ERROR
        : "";
    if (problem) {
      removePhoto();
      return setError(problem);
    }
    setPhoto({ file, url: URL.createObjectURL(file) });
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    if (!caseId && !fields.customer.trim()) return setError("Escribí tu nombre.");
    if (!fields.text.trim()) return setError("Escribí tu mensaje.");
    const form = new FormData(event.currentTarget);
    form.delete("photo");
    if (photo) form.set("photo", photo.file);
    if (caseId) form.set("caseId", caseId);
    setError("");
    setSending({ text: fields.text, url: photo?.url ?? null });
    startTransition(async () => {
      try {
        const result = await sendMessage(form);
        if (!result.ok) {
          setError(result.error);
          setSending(null);
          return;
        }
        if (!caseId) return router.push(`/caso/${result.caseId}`);
        startTransition(() => {
          setFields(emptyFields);
          removePhoto();
          setSending(null);
        });
      } catch {
        setError("No pudimos enviar tu mensaje. Revisá tu conexión y probá de nuevo.");
        setSending(null);
      }
    });
  }

  return (
    <div className="chat">
      {view?.safety && (
        <p className="safety" role="alert">
          <strong>Importante. </strong>
          {SAFETY_NOTICE}
        </p>
      )}
      <details className="rules">
        <summary>Cómo trabajamos</summary>
        <ul>
          {POLICY_TOPICS.map((topic) => (
            <li key={topic}>{policyText(topic)}</li>
          ))}
        </ul>
      </details>
      <ol className="messages" aria-live="polite">
        {!view && (
          <li className="bubble bubble-team">
            <span className="bubble-author">Carestino</span>
            <p>Hola, estamos para ayudarte. Contanos qué pasó con tu compra y, si podés, sumá una foto.</p>
          </li>
        )}
        {view?.messages.map((message) => <Bubble key={message.id} message={message} />)}
        {view && (
          <li className="bubble bubble-system">
            <span className="bubble-author">Aviso automático</span>
            {view.status.map((line) => (
              <p key={line}>{line}</p>
            ))}
          </li>
        )}
        {view?.replies.map((message) => <Bubble key={message.id} message={message} />)}
        {view?.resolved && (
          <li className="bubble bubble-system">
            <p>Tu caso está resuelto. Si necesitás algo más, escribinos acá y lo volvemos a abrir.</p>
          </li>
        )}
        {sending && (
          <>
            <li className="bubble bubble-own">
              <span className="bubble-author">Vos</span>
              <p>{sending.text}</p>
              {sending.url && <img src={sending.url} alt="Foto que estás enviando" />}
            </li>
            <li className="bubble bubble-system progress-bubble">
              <p>Estamos leyendo tu mensaje...</p>
              <progress aria-label="Enviando" />
            </li>
          </>
        )}
      </ol>

      <form className="composer" onSubmit={submit} noValidate>
        {!caseId && (
          <label>
            Tu nombre
            <input {...bind("customer")} autoComplete="name" maxLength={80} required />
          </label>
        )}
        <label>
          {caseId ? "Seguir escribiendo" : "Tu mensaje"}
          <textarea {...bind("text")} rows={4} maxLength={2000} required />
        </label>
        <div className="photo-field">
          <label>
            Foto (opcional)
            <input
              ref={fileInput}
              type="file"
              name="photo"
              accept={PHOTO_TYPES.join(",")}
              onChange={(event) => choosePhoto(event.target.files?.[0])}
            />
          </label>
          {photo && (
            <figure className="preview">
              <img src={photo.url} alt="Vista previa de tu foto" />
              <button type="button" className="secondary" onClick={removePhoto}>
                Quitar foto
              </button>
            </figure>
          )}
        </div>
        {!caseId && (
          <details>
            <summary>Datos del pedido (opcional)</summary>
            <div className="fields">
              <label>
                Producto
                <input {...bind("product")} maxLength={100} />
              </label>
              <label>
                Precio
                <input {...bind("price")} inputMode="numeric" placeholder="Ej.: 150000" />
              </label>
              <label>
                Fecha y hora de entrega
                <input {...bind("deliveredAt")} type="datetime-local" />
              </label>
            </div>
          </details>
        )}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <button type="submit" disabled={pending}>
          {pending ? "Enviando..." : "Enviar"}
        </button>
      </form>
    </div>
  );
}

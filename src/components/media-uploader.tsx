"use client";
/* eslint-disable @next/next/no-img-element -- Same-origin, private media thumbnails. */
import { useRef, useState } from "react";
import { useActionHydration } from "./action-hydration";
import { useMediaTransfers } from "./media-transfers";
import {
  finishMediaUploadAction,
  prepareMediaUploadAction,
} from "@/server/actions/job-media";

type Tag = "before" | "after" | "issue" | "quote" | "other";
type Purpose = "general" | "intake" | "finding" | "walkaround";
type Transfer = {
  id: string;
  file: File;
  state: "queued" | "uploading" | "done" | "error";
  message: string;
  fileId?: string;
  uploaded?: boolean;
  finishRequest: string;
  caption: string;
  tag: Tag;
};
const TAGS: [Tag, string][] = [
  ["before", "Before"],
  ["after", "After"],
  ["issue", "Found an issue"],
  ["quote", "For the quote"],
  ["other", "Other"],
];
async function shrink(file: File): Promise<Blob> {
  if (!file.type.startsWith("image/")) return file;
  let bitmap: ImageBitmap | undefined;
  try {
    bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const context = canvas.getContext("2d");
    if (!context) return file;
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const body = await new Promise<Blob | null>((r) =>
      canvas.toBlob(r, "image/jpeg", 0.82),
    );
    return body && body.size < file.size ? body : file;
  } catch {
    return file;
  } finally {
    bitmap?.close();
  }
}
export function MediaUploader({
  customerId,
  jobId,
  vehicleId,
  serviceAssetId,
  appointmentId,
  defaultTag = "before",
  purpose = "general",
  inspectionItemKey,
  inspectionItemLabel,
}: {
  customerId: string;
  jobId?: string;
  vehicleId?: string | null;
  serviceAssetId?: string | null;
  appointmentId?: string;
  defaultTag?: Tag;
  purpose?: Purpose;
  inspectionItemKey?: string;
  inspectionItemLabel?: string;
}) {
  const ready = useActionHydration(),
    input = useRef<HTMLInputElement>(null),
    processing = useRef(false);
  const transfers = useMediaTransfers();
  const queue = useRef<Transfer[]>([]);
  const [rows, setRows] = useState<Transfer[]>([]),
    [tag, setTag] = useState<Tag>(defaultTag),
    [caption, setCaption] = useState(""),
    [status, setStatus] = useState("");
  const repaint = () => setRows(queue.current.map((t) => ({ ...t })));
  async function run() {
    if (processing.current) return;
    processing.current = true;
    transfers.change(1);
    try {
      for (const t of queue.current) {
        if (t.state !== "queued") continue;
        t.state = "uploading";
        t.message = "Preparing…";
        repaint();
        try {
          if (
            (purpose === "finding" || purpose === "intake") &&
            !t.file.type.startsWith("image/")
          )
            throw new Error("Choose an image for this step.");
          if (purpose === "walkaround" && !t.file.type.startsWith("video/"))
            throw new Error("Choose a video for the technician summary.");
          if (!t.uploaded) {
            const body = await shrink(t.file),
              contentType =
                body === t.file ? t.file.type || "image/jpeg" : "image/jpeg";
            const prep = await prepareMediaUploadAction({
              customerId,
              contentType,
              byteSize: body.size,
              clientRequestId: crypto.randomUUID(),
            });
            if (!prep.ok) throw new Error(prep.error.message);
            const prepared = prep.data as {
              fileId: string;
              uploadUrl?: string;
            };
            if (!prepared.uploadUrl)
              throw new Error("Could not prepare the upload. Retry this file.");
            t.fileId = prepared.fileId;
            t.message = "Uploading…";
            repaint();
            const put = await fetch(prepared.uploadUrl, {
              method: "PUT",
              body,
              headers: { "Content-Type": contentType },
            });
            if (!put.ok)
              throw new Error("Upload interrupted. Retry this file.");
            t.uploaded = true;
          }
          t.message = "Saving…";
          repaint();
          const saved = await finishMediaUploadAction({
            customerId,
            fileId: t.fileId!,
            ...(jobId ? { jobId } : {}),
            ...(vehicleId ? { vehicleId } : {}),
            ...(serviceAssetId ? { serviceAssetId } : {}),
            ...(appointmentId ? { appointmentId } : {}),
            tag: t.tag,
            caption: t.caption,
            mediaPurpose: purpose,
            ...(purpose === "finding" && inspectionItemKey
              ? { inspectionItemKey }
              : {}),
            showCustomer: false,
            clientRequestId: t.finishRequest,
          });
          if (!saved.ok) throw new Error(saved.error.message);
          t.state = "done";
          t.message = "Saved · private until shared by the advisor";
        } catch (error) {
          t.state = "error";
          t.message =
            error instanceof Error
              ? error.message
              : "Could not confirm upload. Retry this file.";
        }
        repaint();
      }
    } finally {
      processing.current = false;
      transfers.change(-1);
    }
  }
  function add(files: FileList) {
    if (
      files.length > 20 ||
      queue.current.filter((t) => t.state !== "done").length + files.length > 20
    ) {
      setStatus("Choose up to 20 files at a time.");
      return;
    }
    setStatus("");
    const effectiveTag =
      purpose === "intake"
        ? "before"
        : purpose === "finding"
          ? "issue"
          : purpose === "walkaround"
            ? "quote"
            : tag;
    const text =
      purpose === "finding"
        ? `Inspection: ${inspectionItemLabel || inspectionItemKey || "Finding"}${caption ? " — " + caption : ""}`
        : purpose === "walkaround"
          ? "Technician inspection summary video"
          : caption;
    queue.current.push(
      ...Array.from(files, (file) => ({
        id: crypto.randomUUID(),
        file,
        state: "queued" as const,
        message: "Queued",
        finishRequest: crypto.randomUUID(),
        caption: text.slice(0, 500),
        tag: effectiveTag as Tag,
      })),
    );
    repaint();
    if (input.current) input.current.value = "";
    void run();
  }
  const busy = rows.some(
    (t) => t.state === "uploading" || t.state === "queued",
  );
  return (
    <div
      className={`media-uploader${purpose !== "general" ? " media-uploader-compact" : ""}`}
      data-ux-ready={ready}
    >
      {purpose === "general" && (
        <>
          <fieldset className="chips">
            <legend>What is it?</legend>
            {TAGS.map(([value, label]) => (
              <label key={value}>
                <input
                  type="radio"
                  name={`media-tag-${jobId ?? customerId}`}
                  checked={tag === value}
                  onChange={() => setTag(value)}
                />
                {label}
              </label>
            ))}
          </fieldset>
          <label>
            Note (optional)
            <input
              value={caption}
              maxLength={500}
              onChange={(e) => setCaption(e.target.value)}
              placeholder="Describe the photo or video"
            />
          </label>
        </>
      )}
      <label>
        Photos or video
        <input
          ref={input}
          type="file"
          accept={
            purpose === "walkaround"
              ? "video/*"
              : purpose === "finding" || purpose === "intake"
                ? "image/*"
                : "image/*,video/*"
          }
          multiple={purpose !== "walkaround"}
          disabled={!ready || busy}
          onChange={(e) => {
            if (e.target.files?.length) add(e.target.files);
          }}
        />
      </label>
      <p className="muted">
        {purpose === "walkaround"
          ? "Record a short summary video."
          : "Select several photos together. Your current notes stay on this page."}
      </p>
      {rows.map((t) => (
        <div className="card" key={t.id}>
          {t.state === "done" && t.file.type.startsWith("image/") && (
            <img
              src={`/media/${t.fileId}`}
              alt={t.caption || t.file.name}
              width={160}
              height={120}
              loading="lazy"
            />
          )}
          <p>
            {t.file.name} · {t.message}
          </p>
          {t.state === "error" && (
            <button
              type="button"
              className="btn secondary"
              disabled={busy}
              onClick={() => {
                t.state = "queued";
                const item = queue.current.find((i) => i.id === t.id);
                if (item) item.state = "queued";
                repaint();
                void run();
              }}
            >
              Retry {t.file.name}
            </button>
          )}
        </div>
      ))}
      {status && <p role="status">{status}</p>}
    </div>
  );
}

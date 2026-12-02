"use client";
import { useRef, useState } from "react";
import { saveShopWorkflowAction } from "@/server/actions/shop-workflow";
import {
  shopWorkflowInput,
  type ShopWorkflow,
  type MarkupTier,
} from "@/lib/shop-workflow";
import { useActionHydration } from "./action-hydration";

export function ShopWorkflowSettings({
  initial,
  readOnly,
}: {
  initial: ShopWorkflow;
  readOnly: boolean;
}) {
  const ready = useActionHydration();
  const [tiers, setTiers] = useState<MarkupTier[]>(initial.partsMarkup);
  const [brand, setBrand] = useState(initial.brand);
  const [busy, setBusy] = useState(false);
  const [readingImage, setReadingImage] = useState(false);
  const [message, setMessage] = useState("");
  const request = useRef(crypto.randomUUID());
  function edit(index: number, patch: Partial<MarkupTier>) {
    setTiers((t) => t.map((r, i) => (i === index ? { ...r, ...patch } : r)));
    request.current = crypto.randomUUID();
  }
  async function image(file: File | undefined, key: "logo" | "photo") {
    if (!file || readingImage || busy) return;
    if (!/^image\/(png|jpeg|webp)$/.test(file.type) || file.size > 8000000) {
      setMessage("Choose a PNG, JPEG or WebP image under 8 MB.");
      return;
    }
    setReadingImage(true);
    try {
      const bitmap = await createImageBitmap(file),
        canvas = document.createElement("canvas");
      const scale = Math.min(
        1,
        (key === "logo" ? 320 : 800) / Math.max(bitmap.width, bitmap.height),
      );
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const context = canvas.getContext("2d");
      if (!context) throw new Error();
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      bitmap.close();
      const data = canvas.toDataURL("image/jpeg", 0.7);
      if (data.length > 160000) {
        setMessage(
          "That image is still too large. Choose a simpler or smaller image.",
        );
        return;
      }
      setBrand((b) => ({ ...b, [key]: data }));
      request.current = crypto.randomUUID();
    } catch {
      setMessage("Could not read that image. Try PNG or JPEG.");
    } finally {
      setReadingImage(false);
    }
  }
  return (
    <form
      className="card stack"
      data-ux-ready={ready}
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy || readingImage || !ready || readOnly) return;
        const input = shopWorkflowInput.safeParse({
          partsMarkup: tiers,
          brand,
        });
        if (!input.success) {
          setMessage(input.error.issues.map((i) => i.message).join(" "));
          return;
        }
        setBusy(true);
        setMessage("");
        try {
          const r = await saveShopWorkflowAction({
            settings: JSON.stringify(input.data),
            clientRequestId: request.current,
          });
          setMessage(r.ok ? "Settings saved." : r.error.message);
          if (r.ok) request.current = crypto.randomUUID();
        } catch {
          setMessage("Settings were not saved. Your entries are still here.");
        } finally {
          setBusy(false);
        }
      }}
    >
      <fieldset
        className="hydration-fields"
        disabled={!ready || busy || readingImage || readOnly}
      >
        <h2>Parts markup</h2>
        <p>
          Set the selling price from each part’s unit cost. A 100% markup
          doubles the cost. Prices change only when you choose Use parts pricing
          on a draft.
        </p>
        {!tiers.length && <p>No parts pricing rule is enabled.</p>}
        {tiers.map((t, index) => (
          <fieldset key={index} className="card">
            <legend>Cost tier {index + 1}</legend>
            <label>
              Unit cost up to ($) — leave the last limit blank
              <input
                type="number"
                min="0.01"
                step="0.01"
                value={t.upToCents === null ? "" : t.upToCents / 100}
                onChange={(e) =>
                  edit(index, {
                    upToCents:
                      e.target.value === ""
                        ? null
                        : Math.round(Number(e.target.value) * 100),
                  })
                }
              />
            </label>
            <label>
              Markup on cost (%)
              <input
                type="number"
                min="0"
                max="1000"
                step="0.01"
                value={t.markupBps / 100}
                onChange={(e) =>
                  edit(index, {
                    markupBps: Math.round(Number(e.target.value) * 100),
                  })
                }
              />
            </label>
            <button
              className="btn secondary"
              type="button"
              onClick={() => {
                setTiers((t) => t.filter((_, i) => i !== index));
                request.current = crypto.randomUUID();
              }}
            >
              Remove tier
            </button>
          </fieldset>
        ))}
        {tiers.length < 10 && (
          <button
            className="btn secondary"
            type="button"
            onClick={() => {
              setTiers((t) => [
                ...t.map((r, i) =>
                  i === t.length - 1 && r.upToCents === null
                    ? {
                        ...r,
                        upToCents: Math.max(
                          10000,
                          (t.at(-2)?.upToCents ?? 0) + 10000,
                        ),
                      }
                    : r,
                ),
                { upToCents: null, markupBps: 0 },
              ]);
              request.current = crypto.randomUUID();
            }}
          >
            Add cost tier
          </button>
        )}
        <h2>Customer-page details</h2>
        <label>
          Contact person (optional)
          <input
            maxLength={80}
            value={brand.contactName}
            onChange={(e) => {
              setBrand((b) => ({ ...b, contactName: e.target.value }));
              request.current = crypto.randomUUID();
            }}
          />
        </label>
        <label>
          Short shop introduction (optional)
          <input
            maxLength={160}
            value={brand.tagline}
            onChange={(e) => {
              setBrand((b) => ({ ...b, tagline: e.target.value }));
              request.current = crypto.randomUUID();
            }}
          />
        </label>
        <label>
          Shop logo (optional)
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp"
            onChange={(e) => void image(e.target.files?.[0], "logo")}
          />
        </label>
        {brand.logo && (
          <p>
            Logo selected.{" "}
            <button
              className="btn secondary"
              type="button"
              onClick={() => {
                setBrand((b) => ({ ...b, logo: undefined }));
                request.current = crypto.randomUUID();
              }}
            >
              Remove logo
            </button>
          </p>
        )}
        <label>
          Shop photo (optional)
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp"
            onChange={(e) => void image(e.target.files?.[0], "photo")}
          />
        </label>
        {brand.photo && (
          <p>
            Shop photo selected.{" "}
            <button
              className="btn secondary"
              type="button"
              onClick={() => {
                setBrand((b) => ({ ...b, photo: undefined }));
                request.current = crypto.randomUUID();
              }}
            >
              Remove shop photo
            </button>
          </p>
        )}
        <button className="btn primary" disabled={busy}>
          {busy ? "Saving…" : "Save pricing & customer details"}
        </button>
      </fieldset>
      {message && <p role="status">{message}</p>}
    </form>
  );
}

"use client";
import { useState } from "react";
import { createCustomerAction } from "@/server/actions/customers";
export type CustomerChoice = { id: string; name: string };
export function CustomerPicker({
  options,
  value,
  onChange,
  id = "customerId",
  fixed = false,
}: {
  options: CustomerChoice[];
  value: string;
  // The name comes along so a just-added customer can be shown by name.
  onChange: (id: string, name?: string) => void;
  id?: string;
  // Started from a customer: show their name, with a way to change it.
  fixed?: boolean;
}) {
  const [changing, setChanging] = useState(false),
    [query, setQuery] = useState(""),
    [added, setAdded] = useState<CustomerChoice[]>([]),
    [first, setFirst] = useState(""),
    [last, setLast] = useState(""),
    [phone, setPhone] = useState(""),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState(""),
    // Returning or new: one or the other, so a new person's details are never
    // typed while someone else is still selected.
    [mode, setMode] = useState<"returning" | "new">("returning");
  const all = [
      ...options,
      ...added.filter((a) => !options.some((o) => o.id === a.id)),
    ],
    matches = all.filter((c) =>
      c.name.toLowerCase().includes(query.trim().toLowerCase()),
    ),
    visible = matches.slice(0, 50);
  const selected = all.find((c) => c.id === value);
  if (selected && !visible.some((c) => c.id === value))
    visible.unshift(selected);
  if (fixed && selected && !changing)
    return (
      <section className="fixed-choice">
        <label htmlFor={id}>Customer</label>
        <div>
          <strong>{selected.name}</strong>
          <button
            type="button"
            className="btn secondary"
            onClick={() => setChanging(true)}
          >
            Change customer
          </button>
        </div>
        <select
          id={id}
          name="customerId"
          hidden
          value={value}
          onChange={(e) => onChange(e.target.value)}
        >
          <option value={selected.id}>{selected.name}</option>
        </select>
      </section>
    );
  return (
    <section>
      <fieldset className="chips customer-mode">
        <legend>Who is this for?</legend>
        <label>
          <input
            type="radio"
            name={`${id}-mode`}
            checked={mode === "returning"}
            onChange={() => {
              setMode("returning");
              setMessage("");
            }}
          />
          Returning customer
        </label>
        <label>
          <input
            type="radio"
            name={`${id}-mode`}
            checked={mode === "new"}
            onChange={() => {
              setMode("new");
              setMessage("");
              onChange("");
            }}
          />
          New customer
        </label>
      </fieldset>
      {mode === "returning" && (
        <>
          <label htmlFor={`${id}-search`}>Find customer</label>
          <input
            id={`${id}-search`}
            type="search"
            value={query}
            onChange={(e) => {
              const q = e.target.value;
              setQuery(q);
              // One customer matches: pick them, so there's no second step.
              const hits = all.filter((c) =>
                c.name.toLowerCase().includes(q.trim().toLowerCase()),
              );
              if (
                q.trim().length >= 2 &&
                hits.length === 1 &&
                hits[0].id !== value
              )
                onChange(hits[0].id, hits[0].name);
            }}
            placeholder="Type a name…"
          />
          <label htmlFor={id}>Customer</label>
          <select
            id={id}
            name="customerId"
            required
            value={value}
            onChange={(e) => onChange(e.target.value)}
          >
            <option value="">Choose customer</option>
            {visible.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          {matches.length > 50 && (
            <p className="muted">
              Showing 50 matches. Type more of the name to narrow the list.
            </p>
          )}
          {message && <p role="status">{message}</p>}
        </>
      )}
      {mode === "new" && (
        <>
          <label htmlFor={`${id}-first`}>New customer first name</label>
          <input
            id={`${id}-first`}
            value={first}
            maxLength={100}
            onChange={(e) => setFirst(e.target.value)}
          />
          <label htmlFor={`${id}-last`}>New customer last name</label>
          <input
            id={`${id}-last`}
            value={last}
            maxLength={100}
            onChange={(e) => setLast(e.target.value)}
          />
          <label htmlFor={`${id}-phone`}>New customer phone</label>
          <input
            id={`${id}-phone`}
            type="tel"
            value={phone}
            maxLength={40}
            onChange={(e) => setPhone(e.target.value)}
          />
          <button
            type="button"
            className="btn secondary"
            disabled={busy}
            onClick={async () => {
              if (!first.trim() && !last.trim()) {
                setMessage("Enter a name.");
                return;
              }
              setBusy(true);
              try {
                const r = await createCustomerAction({
                  firstName: first,
                  lastName: last,
                  phone,
                  clientRequestId: crypto.randomUUID(),
                });
                if (r.ok) {
                  const data = r.data as { id: string; displayName: string };
                  setAdded((a) => [
                    ...a,
                    { id: data.id, name: data.displayName },
                  ]);
                  setQuery("");
                  onChange(data.id);
                  setMode("returning");
                  setMessage("Customer added and selected.");
                  setFirst("");
                  setLast("");
                  setPhone("");
                } else if (r.error.duplicate) {
                  const existing = r.error.duplicate;
                  setAdded((a) =>
                    a.some((x) => x.id === existing.id)
                      ? a
                      : [...a, { id: existing.id, name: existing.name }],
                  );
                  setQuery("");
                  onChange(existing.id);
                  setMode("returning");
                  setMessage(
                    `${existing.name} is already a customer with that number, so we selected them.`,
                  );
                  setFirst("");
                  setLast("");
                  setPhone("");
                } else setMessage(r.error.message);
              } catch {
                setMessage(
                  "Could not add the customer. Your entries are kept.",
                );
              } finally {
                setBusy(false);
              }
            }}
          >
            Add and select customer
          </button>
          {message && <p role="status">{message}</p>}
        </>
      )}
    </section>
  );
}

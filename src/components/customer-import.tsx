"use client";
import { useRef, useState } from "react";
import { CUSTOMER_CSV_TEMPLATE } from "@/lib/customer-csv-template";
import {
  importCustomersAction,
  previewCustomerImportAction,
} from "@/server/actions/customer-import";
import { useActionHydration } from "./action-hydration";

type PreviewRow = {
  row: number;
  name: string;
  vehicle: string;
  action: string;
  error?: string;
};
export function CustomerImport({ readOnly = false }: { readOnly?: boolean }) {
  const ready = useActionHydration();
  const fileInput = useRef<HTMLInputElement>(null);
  const [csv, setCsv] = useState("");
  const [rows, setRows] = useState<PreviewRow[]>([]);
  const [selected, setSelected] = useState<number[]>([]);
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const [done, setDone] = useState(false);
  const [fileName, setFileName] = useState("");
  async function preview() {
    setPending(true);
    setMessage("");
    setDone(false);
    try {
      const result = await previewCustomerImportAction({
        clientRequestId: crypto.randomUUID(),
        csv,
      });
      if (!result.ok) {
        setMessage(result.error.message);
        return;
      }
      setRows(result.data.rows);
      setSelected(
        result.data.rows.filter((row) => !row.error).map((row) => row.row),
      );
      setRequestId(crypto.randomUUID());
    } catch {
      setMessage(
        "Could not preview this file. Check your connection and try again.",
      );
    } finally {
      setPending(false);
    }
  }
  async function commit() {
    setPending(true);
    setMessage("");
    try {
      const result = await importCustomersAction({
        clientRequestId: requestId,
        csv,
        selectedRows: selected,
      });
      if (!result.ok) {
        setMessage(result.error.message);
        return;
      }
      setDone(true);
      setMessage(result.data.message);
      setRows([]);
      setSelected([]);
      setCsv("");
      setFileName("");
      if (fileInput.current) fileInput.current.value = "";
    } catch {
      setMessage(
        "Import could not be confirmed. Retry with this file to check the same saved request.",
      );
    } finally {
      setPending(false);
    }
  }
  function template() {
    const url = URL.createObjectURL(
      new Blob([CUSTOMER_CSV_TEMPLATE], { type: "text/csv;charset=utf-8" }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = "customer_vehicle_import.csv";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return (
    <div className="stack">
      <button
        className="btn secondary"
        type="button"
        onClick={template}
        disabled={!ready}
      >
        Download CSV template
      </button>
      <p className="muted">
        Use one row per vehicle. Repeat the same customer name and phone or
        email for their other vehicles. Leave all vehicle fields blank for a
        customer without a vehicle. Existing records are matched by contact and
        VIN or plate; their information is kept.
      </p>
      <label>
        Customer CSV file — up to 250 rows, 500 KB
        <input
          ref={fileInput}
          type="file"
          accept=".csv,text/csv"
          disabled={!ready || pending || readOnly}
          onChange={async (event) => {
            const file = event.target.files?.[0];
            setRows([]);
            setSelected([]);
            setDone(false);
            setMessage("");
            setCsv("");
            if (!file) return;
            if (file.size > 512000) {
              setMessage("Choose a CSV file no larger than 500 KB.");
              return;
            }
            try {
              setCsv(await file.text());
              setFileName(file.name);
            } catch {
              setMessage("Could not read this file.");
            }
          }}
        />
      </label>
      {!rows.length && (
        <button
          className="btn primary"
          type="button"
          disabled={!ready || pending || readOnly || !csv}
          onClick={preview}
        >
          {pending ? "Reading file…" : "Preview import"}
        </button>
      )}
      {message && (
        <p role={done ? "status" : "alert"} className="notice">
          {message}
        </p>
      )}
      {!!rows.length && (
        <section className="card" aria-label="Import preview">
          <h2>Review {fileName}</h2>
          <p>
            {selected.length} of {rows.length} rows selected. Rows with problems
            are excluded. Import rechecks the file and saves all selected rows
            together.
          </p>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Import</th>
                  <th>CSV row</th>
                  <th>Customer / vehicle</th>
                  <th>Result</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.row}>
                    <td>
                      <label>
                        Include
                        <input
                          aria-label={`Import CSV row ${row.row}`}
                          type="checkbox"
                          disabled={!!row.error || pending}
                          checked={selected.includes(row.row)}
                          onChange={(event) =>
                            setSelected((current) =>
                              event.target.checked
                                ? [...current, row.row]
                                : current.filter((id) => id !== row.row),
                            )
                          }
                        />
                      </label>
                    </td>
                    <td>{row.row}</td>
                    <td>
                      {row.name}
                      <br />
                      {row.vehicle}
                    </td>
                    <td>{row.error || row.action}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="muted">
            Check these matches before continuing. Uncheck any row you do not
            want to import. No customer messages are sent.
          </p>
          <button
            className="btn primary"
            type="button"
            disabled={pending || !selected.length || readOnly}
            onClick={commit}
          >
            {pending ? "Importing…" : `Import ${selected.length} selected rows`}
          </button>
        </section>
      )}
    </div>
  );
}

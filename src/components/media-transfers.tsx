"use client";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
} from "react";
const Transfers = createContext({
  pending: 0,
  change: (() => {}) as (delta: number) => void,
});
export function MediaTransfers({ children }: { children: React.ReactNode }) {
  const [pending, setPending] = useState(0),
    [message, setMessage] = useState("");
  const change = useCallback(
    (delta: number) => setPending((n) => Math.max(0, n + delta)),
    [],
  );
  useEffect(() => {
    if (!pending) return;
    const leaving = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    const navigating = (e: MouseEvent) => {
      if ((e.target as Element)?.closest("a[href]")) {
        e.preventDefault();
        setMessage(
          "Wait for photo and video uploads to finish before leaving this page.",
        );
      }
    };
    window.addEventListener("beforeunload", leaving);
    document.addEventListener("click", navigating, true);
    return () => {
      window.removeEventListener("beforeunload", leaving);
      document.removeEventListener("click", navigating, true);
    };
  }, [pending]);
  return (
    <Transfers.Provider value={{ pending, change }}>
      {children}
      {pending > 0 && (
        <p className="notice" role="status">
          {message || "Photos and videos are uploading. Keep this page open."}
        </p>
      )}
    </Transfers.Provider>
  );
}
export const useMediaTransfers = () => useContext(Transfers);

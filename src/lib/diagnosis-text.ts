export function diagnosisText(diagnosis: string) {
  try {
    const value: unknown = JSON.parse(diagnosis);
    if (value && typeof value === "object" && !Array.isArray(value)) {
      const fields: Record<string, string> = {
        symptoms: "Reported symptoms",
        tests: "Checks performed",
        codes: "Diagnostic codes",
        cause: "What we found",
        recommendation: "Recommended work",
      };
      const parts = Object.entries(fields).flatMap(([key, label]) => {
        const v = (value as Record<string, unknown>)[key];
        return typeof v === "string" && v.trim()
          ? [`${label}: ${v.trim()}`]
          : [];
      });
      return (
        parts.join("\n") || "Diagnosis is recorded in the inspection history."
      );
    }
  } catch {
    /* Plain text diagnoses are displayed directly. */
  }
  return diagnosis;
}

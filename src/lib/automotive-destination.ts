const views: Record<string, string> = {
  appointments: "/app/schedule",
  tasks: "/app/tasks",
  customers: "/app/customers",
  jobs: "/app/jobs",
  reports: "/app/reports",
  settings: "/app/settings",
  billing: "/app/settings/billing",
  payments: "/app/settings/payments",
  authorization: "/app/settings/approval",
};
export function automotiveDestination(
  input: Record<string, string | string[] | undefined>,
) {
  const get = (key: string) =>
    typeof input[key] === "string" ? (input[key] as string) : "";
  const q = new URLSearchParams();
  let path = views[get("view")] ?? "/app";
  let hash = "";
  if (get("ro")) {
    path = "/app/jobs";
    q.set(get("tab") === "estimate" ? "edit" : "job", get("ro"));
    const tab = get("tab");
    if (
      ["diagnosis", "inspection", "work", "media"].includes(tab) &&
      get("tech") === "1"
    )
      q.set("mode", "technician");
    if (["history", "inspection", "work"].includes(tab)) q.set("tab", tab);
    if (tab === "documents") q.set("tab", "files");
    if (tab === "media") q.set("tab", "photos");
    if (tab === "review") hash = "#customer-proposal-review";
  } else if (get("customer"))
    path = `/app/customers/${encodeURIComponent(get("customer"))}`;
  else if (get("new") === "1") {
    path = "/app/jobs";
    q.set("new", "1");
  } else if (get("newCustomer") === "1") path = "/app/customers/new";
  for (const key of [
    "customerId",
    "vehicleId",
    "sourceAppointmentId",
    "sourceRecoveryItemId",
    "sourceContactActivityId",
    "started",
    "stripe",
    "section",
    "q",
    "report",
    "range",
    "from",
    "to",
  ])
    if (get(key)) q.set(key, get(key));
  return path + (q.size ? "?" + q.toString() : "") + hash;
}

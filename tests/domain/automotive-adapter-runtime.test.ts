import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";
import { webcrypto } from "node:crypto";
import { expect, it } from "vitest";

// Execute the real approved script and adapter, rather than testing copies of
// its functions. This catches a missing prototype symbol before deployment.
function runtime() {
  const html = readFileSync(
    "docs/approved-designs/automotive-unified.html",
    "utf8",
  );
  const script = html.slice(
    html.indexOf("<script>") + 8,
    html.lastIndexOf("</script>"),
  );
  const bridge = readFileSync("src/app/automotive/live-bridge.js", "utf8");
  const boot = script.lastIndexOf("save();render();");
  const requests: { operation: string; payload: { items?: string } }[] = [];
  const context = createContext({
    console,
    crypto: webcrypto,
    URLSearchParams,
    URL,
    setInterval: () => 0,
    setTimeout,
    clearTimeout,
    localStorage: { getItem: () => null, setItem: () => {} },
    window: {
      location: { search: "", hash: "" },
      addEventListener: () => {},
      scrollY: 0,
      scrollTo: () => {},
    },
    document: { addEventListener: () => {}, querySelector: () => null },
    fetch: async (_: string, request: { body: string }) => {
      requests.push(JSON.parse(request.body));
      return {
        headers: new Headers({ "content-type": "application/json" }),
        json: async () => ({ ok: true, data: { complete: false } }),
      };
    },
  });
  runInContext(script.slice(0, boot) + bridge, context);
  runInContext(
    `render=()=>{};data.ros[0].stage="inspection";data.ros[0].inspectionMode="quick";data.ros[0].inspectionItems=[{key:"0-0",label:"First",status:"unchecked",note:"",section:"Safety"},{key:"0-1",label:"Second",status:"unchecked",note:"",section:"Safety"}];data.ros[0].inspectionAssessment={diagnosis:"",bay:"",vehiclePickedUp:false};`,
    context,
  );
  return { context, requests };
}

it("boots the real adapter and retains both results from rapid checkpoint changes", async () => {
  const { context, requests } = runtime();
  await runInContext(
    `Promise.all([setTechCheck(data.ros[0].id,"0-0","good"),setTechCheck(data.ros[0].id,"0-1","watch")])`,
    context,
  );
  expect(requests).toHaveLength(2);
  expect(JSON.parse(requests[1].payload.items!)).toMatchObject([
    { key: "0-0", status: "good" },
    { key: "0-1", status: "watch" },
  ]);
});

it("renders an empty diagnosis-only checklist without passing unchecked components", () => {
  const { context } = runtime();
  const html = runInContext(
    `data.ros[0].inspectionMode="skip";data.ros[0].inspectionItems=[];techInspectionWizard(data.ros[0])`,
    context,
  );
  expect(html).toContain("checklist skipped");
  expect(html).toContain("other components were not assessed");
  expect(html).not.toContain('class="tech-check ');
});

it("does not submit or navigate away while evidence uploads are running", async () => {
  const { context, requests } = runtime();
  await runInContext(
    `data.ros[0].inspectionItems.forEach(item=>item.status="good");data.ros[0].inspectionAssessment={diagnosis:"Confirmed concern",bay:"1",vehiclePickedUp:true};mediaTransfers.set("pending",{state:"uploading"});submitInspectionComplete(data.ros[0].id)`,
    context,
  );
  expect(requests).toHaveLength(0);
});

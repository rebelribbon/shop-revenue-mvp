"use server";
import { z } from "zod";
import {
  getShopWorkflow,
  saveShopWorkflow,
  setJobHold,
} from "@/domain/shop-workflow";
import { requireAssignedJob } from "@/domain/job-access";
import { holdInput, shopWorkflowInput } from "@/lib/shop-workflow";
import { defineShopAction } from "./define";

export const saveShopWorkflowAction = defineShopAction({
  name: "saveShopWorkflow",
  ownerOnly: true,
  input: z.object({ settings: z.string().max(340000) }),
  run: async ({ tx, meta }, i) => {
    const current = await getShopWorkflow(tx);
    return saveShopWorkflow(
      tx,
      meta,
      shopWorkflowInput.parse({ ...current, ...JSON.parse(i.settings) }),
    );
  },
});
export const setJobHoldAction = defineShopAction({
  name: "setJobHold",
  input: holdInput,
  technicianAccess: requireAssignedJob,
  run: ({ tx, meta }, i) => setJobHold(tx, meta, i),
});

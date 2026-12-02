"use server";
import { z } from "zod";
import { createJob, jobInput } from "@/domain/jobs";
import { cancelJob, dismissJobTask } from "@/domain/job-cancel";
import { defineShopAction } from "./define";
export const createJobAction = defineShopAction({
  name: "createJob",
  input: jobInput,
  run: ({ tx }, input) => createJob(tx, input),
});
export const cancelJobAction = defineShopAction({
  name: "cancelJob",
  input: z.object({
    jobId: z.uuid(),
    reason: z.string().trim().min(1).max(1000),
  }),
  run: ({ tx, meta }, input) => cancelJob(tx, meta, input),
});
export const dismissJobTaskAction = defineShopAction({
  name: "dismissJobTask",
  input: z.object({ jobId: z.uuid() }),
  run: ({ tx, meta }, input) => dismissJobTask(tx, meta, input),
});

"use server";
import { assertSessionAssurance } from "@/server/auth/assurance";
import { securityContext } from "@/server/auth/email-security";
import { forgetMyDevices } from "@/server/auth/remembered-device";
export async function forgetRememberedDevicesAction() {
  await assertSessionAssurance();
  await forgetMyDevices(await securityContext());
  return {
    message:
      "Remembered devices removed. Your next sign-in will require verification.",
  };
}

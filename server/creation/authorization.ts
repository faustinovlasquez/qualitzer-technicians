import type { Request } from "express";
import { assertBranch, assertStaffAccount, bearer, currentUser } from "../auth";
import { GatewayError } from "../errors";
import type { Upstream } from "../upstream";

export async function mobileActor(upstream: Upstream, req: Request, branch: number, staffOnly = false) {
  const token = bearer(req);
  const user = await currentUser(upstream, token);
  if (staffOnly) assertStaffAccount(user);
  assertBranch(user, branch);
  if (!Number.isSafeInteger(user.workerId) || user.workerId === null || user.workerId <= 0) throw new GatewayError(403, "WORKER_REQUIRED");
  return { token, user };
}
"use client";

import { useEffect } from "react";
import { crispPush, setCrispUser } from "@/lib/crisp-client";

export interface CrispIdentityData {
  tokenId: string;
  email: string;
  signature: string | null;
  name: string;
  workspaceId: string;
  workspaceName: string;
}

/** Switches the support chat to the signed-in person's own conversation, then tells it who they are. */
export function CrispIdentitySync({ data }: { data: CrispIdentityData }) {
  useEffect(() => {
    setCrispUser(data.tokenId);
    crispPush(["set", "user:email", data.signature ? [data.email, data.signature] : [data.email]]);
    crispPush(["set", "user:nickname", [data.name]]);
    crispPush([
      "set",
      "session:data",
      [
        [
          ["workspace_id", data.workspaceId],
          ["workspace", data.workspaceName],
          ["page", location.pathname],
        ],
      ],
    ]);
  }, [data]);
  return null;
}

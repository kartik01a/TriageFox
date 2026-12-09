"use client";

import { Button } from "@/components/ui/button";
import { crispPush } from "@/lib/crisp-client";

/** Opens the support chat with the signed-in user's identity already attached (see CrispIdentitySync). */
export function HelpButton({ label = "Help" }: { label?: string }) {
  return (
    <Button
      variant="outline"
      size="sm"
      onClick={() => {
        crispPush(["set", "session:data", [[["page", location.pathname]]]]);
        crispPush(["do", "chat:open"]);
      }}
    >
      {label}
    </Button>
  );
}

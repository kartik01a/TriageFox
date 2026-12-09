"use client";

import { Button } from "@/components/ui/button";
import { authClient } from "@/lib/auth-client";
import { setCrispUser } from "@/lib/crisp-client";

export function SignOutButton() {
  return (
    <Button
      variant="outline"
      size="sm"
      onClick={async () => {
        // The next person on this browser must not see this person's support chat.
        setCrispUser(null);
        await authClient.signOut();
        // A full page load, so the chat starts again without anyone's conversation.
        window.location.assign("/login");
      }}
    >
      Sign out
    </Button>
  );
}

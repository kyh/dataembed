"use client";

import { useState } from "react";
import { Button } from "@repo/ui/components/button";

import { authClient } from "@/auth/auth-client";

interface UserMenuProps {
  email: string;
}

const signOutAndLeave = async () => {
  try {
    await authClient.signOut();
  } finally {
    window.location.assign("/");
  }
};

export const UserMenu = ({ email }: UserMenuProps) => {
  const [signingOut, setSigningOut] = useState(false);

  const handleSignOut = async () => {
    setSigningOut(true);
    await signOutAndLeave();
  };

  return (
    <div className="flex items-center gap-3">
      <span className="text-muted-foreground text-sm">{email}</span>
      <Button variant="ghost" size="sm" loading={signingOut} onClick={handleSignOut}>
        Sign out
      </Button>
    </div>
  );
};

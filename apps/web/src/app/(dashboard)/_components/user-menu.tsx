"use client";

import { useState } from "react";
import { Button } from "@repo/ui/components/button";

import { authClient } from "@/auth/auth-client";

type UserMenuProps = {
  email: string;
};

export const UserMenu = ({ email }: UserMenuProps) => {
  const [signingOut, setSigningOut] = useState(false);

  const handleSignOut = async () => {
    setSigningOut(true);
    try {
      await authClient.signOut();
    } finally {
      window.location.assign("/");
    }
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

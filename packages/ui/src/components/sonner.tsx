"use client";

import { Spinner } from "@repo/ui/components/spinner";
import { CircleCheckIcon, InfoIcon, OctagonXIcon, TriangleAlertIcon } from "lucide-react";
import { useTheme } from "next-themes";
import { Toaster as Sonner } from "sonner";
import type { ToasterProps } from "sonner";

const toastStyle: React.CSSProperties & Record<`--${string}`, string> = {
  "--border-radius": "var(--radius-card)",
  "--normal-bg": "var(--popover)",
  "--normal-border": "var(--border)",
  "--normal-text": "var(--popover-foreground)",
};

export const Toaster = ({ ...props }: ToasterProps) => {
  const { theme = "system" } = useTheme();

  return (
    <Sonner
      theme={theme === "light" || theme === "dark" ? theme : "system"}
      className="toaster group"
      icons={{
        error: <OctagonXIcon className="size-4" />,
        info: <InfoIcon className="size-4" />,
        loading: <Spinner />,
        success: <CircleCheckIcon className="size-4" />,
        warning: <TriangleAlertIcon className="size-4" />,
      }}
      style={toastStyle}
      toastOptions={{
        style: {
          boxShadow: "var(--pop-shadow)",
          fontSize: "var(--ui-text, 0.875rem)",
          gap: "0.5rem",
          padding: "0.625rem 0.75rem",
        },
      }}
      {...props}
    />
  );
};

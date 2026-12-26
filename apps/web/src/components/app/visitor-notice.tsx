import { APP_ENTRY_PATH } from "@repo/contract/workspace/workspace-paths";
import { buttonVariants } from "@repo/ui/components/button";
import Link from "next/link";

/** Over every page of the public demo: what it is, that it is read-only, and the way to one's own. */
export const VisitorNotice = ({ signedIn }: { signedIn: boolean }) => (
  <div className="flex shrink-0 items-center gap-3 border-b bg-fill-hover py-1.5 ps-6 pe-3.5 text-xs text-muted-foreground max-md:ps-4 max-md:pe-4">
    <p className="min-w-0 flex-1 text-pretty">
      <span className="font-medium text-foreground">City requests, a live demo.</span>{" "}
      <span className="max-md:hidden">
        Real New York 311 records: search, sort and filter them. They&apos;re read-only.
      </span>
    </p>
    <Link
      href={signedIn ? APP_ENTRY_PATH : "/auth/register"}
      className={buttonVariants({ className: "shrink-0", size: "sm" })}
    >
      {signedIn ? "Your workspace" : "Get your own"}
    </Link>
  </div>
);

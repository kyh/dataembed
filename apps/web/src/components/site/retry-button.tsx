import { siteButtonVariants } from "./site-button.ts";

/** The error pages' way back: it renders the page that failed again. */
export const RetryButton = ({
  className,
  onRetry,
}: {
  className?: string;
  onRetry: () => void;
}) => (
  <button
    type="button"
    onClick={() => {
      onRetry();
    }}
    className={siteButtonVariants({ className, size: "xs" })}
  >
    Try again
  </button>
);

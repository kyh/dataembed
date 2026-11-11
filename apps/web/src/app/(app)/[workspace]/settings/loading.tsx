import { Skeleton } from "@repo/ui/components/skeleton";

// Every page's own folder re-exports this: a parent's loading.tsx doesn't cover a navigation
// between its children, so `next dev` reports that page as blocking.
const Loading = () => <Skeleton className="m-8 h-40" />;

export default Loading;

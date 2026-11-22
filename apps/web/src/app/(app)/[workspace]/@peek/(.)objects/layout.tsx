import { RecordPeekSheet } from "@/app/(app)/[workspace]/_components/record-sheet";

/** Above the record's segments, so peeking another record from the sheet keeps the sheet. */
const Layout = ({ children }: LayoutProps<"/[workspace]/objects">) => (
  <RecordPeekSheet>{children}</RecordPeekSheet>
);

export default Layout;

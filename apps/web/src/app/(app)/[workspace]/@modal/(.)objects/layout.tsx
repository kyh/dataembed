import { RecordSheet } from "@/app/(app)/[workspace]/_components/record-sheet";

/** Above the record's segments, so opening another record from the sheet keeps the sheet. */
const Layout = ({ children }: LayoutProps<"/[workspace]/objects">) => (
  <RecordSheet>{children}</RecordSheet>
);

export default Layout;

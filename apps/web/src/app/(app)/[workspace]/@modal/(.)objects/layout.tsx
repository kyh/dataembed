import { RecordSheet } from "#/app/(app)/[workspace]/_components/record-sheet.tsx";

/** Above the record's segments, so opening another record from the sheet keeps the sheet. */
const Layout = ({ children }: LayoutProps<"/[workspace]/objects">) => (
  <RecordSheet>{children}</RecordSheet>
);

export default Layout;

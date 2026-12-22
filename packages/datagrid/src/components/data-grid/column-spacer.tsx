/** Holds the width of the columns windowed out of a header or body row. */
export const ColumnSpacer = ({ size }: { size: number }) => (
  <div aria-hidden="true" className="shrink-0" style={{ width: size }} />
);

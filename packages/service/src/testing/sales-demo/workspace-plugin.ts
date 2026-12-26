export const salesWorkspace = {
  description: "Pipeline and accounts",
  icon: "chart-line",
  id: "ws-sales-workspace",
  name: "Sales",
  pages: [
    {
      id: "pipeline",
      title: "Pipeline",
      icon: "layers",
      shortcut: "Alt+1",
      body: {
        kind: "spec",
        spec: {
          data: { deals: { procedure: "records.list", input: { object: { $object: "deal" } } } },
          root: {
            type: "recordTable",
            data: "deals",
            columns: [{ $field: "deal.amount", types: ["currency", "number"] }],
          },
        },
      },
    },
    {
      id: "accounts",
      title: "Companies",
      icon: "layers",
      shortcut: "Alt+2",
      body: {
        kind: "spec",
        spec: {
          data: {
            companies: { procedure: "records.list", input: { object: { $object: "company" } } },
          },
          root: { type: "recordTable", data: "companies", columns: [{ $field: "company.name" }] },
        },
      },
    },
  ],
};

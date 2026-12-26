/** A small plugin to import and adapt, over the Power projects demo. */
export const projectsWorkspace = {
  description: "Power plants on their way, and who builds them",
  icon: "layers",
  id: "ws-projects-workspace",
  name: "Projects",
  pages: [
    {
      id: "projects",
      title: "All projects",
      icon: "layers",
      shortcut: "Alt+1",
      body: {
        kind: "spec",
        spec: {
          data: {
            projects: { procedure: "records.list", input: { object: { $object: "project" } } },
          },
          root: {
            type: "recordTable",
            data: "projects",
            columns: [{ $field: "project.capacity", types: ["number"] }],
          },
        },
      },
    },
    {
      id: "developers",
      title: "Developers",
      icon: "layers",
      shortcut: "Alt+2",
      body: {
        kind: "spec",
        spec: {
          data: {
            developers: { procedure: "records.list", input: { object: { $object: "developer" } } },
          },
          root: {
            type: "recordTable",
            data: "developers",
            columns: [{ $field: "developer.name" }],
          },
        },
      },
    },
  ],
};

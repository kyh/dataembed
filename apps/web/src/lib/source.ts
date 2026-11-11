import { loader } from "fumadocs-core/source";

import { docs } from "../../.source/server";

export const source = loader({
  baseUrl: "/docs",
  source: docs.toFumadocsSource(),
});

export const getDocPages = () =>
  source.getPages().map((page) => ({
    description: page.data.description,
    title: page.data.title,
    url: page.url,
  }));

// ai-datagrid is a Next.js app; Next ships a global type augmentation
// (next/dist/types.d.ts) that widens `Crypto.randomUUID()` from the DOM
// lib's branded UUID template-literal type back down to a plain `string`.
// This package has no Next.js dependency to pull that in, so the same
// widening is replicated here rather than touching the vendored call sites
// in data-grid-cell-variants.tsx that rely on it (e.g. comparing
// `crypto.randomUUID()` ids against plain `string` ids).
interface Crypto {
  // oxlint-disable-next-line typescript/method-signature-style -- must stay a method to overload-merge with lib.dom's method signature
  randomUUID(): string;
}

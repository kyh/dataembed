declare const sealedBrand: unique symbol;

/**
 * Ciphertext bound to where it is stored: only `sealSecret` makes one and only `openSecret` reads
 * one, so plaintext written to a sealed column is a type error.
 */
export type Sealed = string & { readonly [sealedBrand]: true };

// A leaf: the catalog imports the contract, which reaches the plugin schemas that name procedures.
import { z } from "zod";

export type ProcedurePath = readonly [namespace: string, procedure: string];

export const procedureNameSchema = z
  .string()
  .max(121)
  .regex(/^[a-z][A-Za-z0-9]*\.[a-z][A-Za-z0-9]*$/u, "Expected <namespace>.<procedure>");

export const procedurePathOf = (name: string): ProcedurePath => {
  const dot = name.indexOf(".");
  return [name.slice(0, dot), name.slice(dot + 1)];
};

export const procedureNameOf = ([namespace, procedure]: ProcedurePath) =>
  `${namespace}.${procedure}`;

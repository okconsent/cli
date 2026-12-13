/**
 * The command line's npm package: one file for Node.js with the schema
 * bundled in, so the published package has no dependencies.
 */
import { type Build, nodeBundle } from "../stage";

export const build: Build = (context) =>
  nodeBundle(context, ["src/main.ts"], { external: false });

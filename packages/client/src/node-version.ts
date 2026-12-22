// The oldest Node major version the published commands run on, as their
// packages' engines ranges and their bundles' target say.
export const minimumNodeMajor = 24;

// nodeVersionProblem says why a command cannot run on a Node version, such as
// process.versions.node, or returns undefined when it can. This module imports
// nothing, so an entry point can check before loading code an older Node may
// lack.
export function nodeVersionProblem(command: string, version: string): string | undefined {
  const major = Number(/^v?(\d+)\./.exec(version)?.[1]);
  if (major >= minimumNodeMajor) {
    return undefined;
  }
  return `${command} needs Node.js ${minimumNodeMajor} or later, but this is Node.js ${version}`;
}

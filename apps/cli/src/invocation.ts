import { cliCommand, npxCommand } from "@wayfarerlabs/agention-client";
import packageJson from "../package.json" with { type: "json" };

// invocation is how this run was started, for a command it prints to be run
// next: with npx, at this version, or by the command's own name. npm tells a
// program it runs so in its environment, which everything below that program
// inherits, so what npm ran must be this command.
export function invocation(environment: NodeJS.ProcessEnv): string {
  const { npm_lifecycle_event: event, npm_lifecycle_script: script } = environment;
  const ranThis = event === "npx" && script?.replace(/^(['"])(.*)\1$/, "$2") === cliCommand;
  return ranThis ? npxCommand(packageJson.version) : cliCommand;
}

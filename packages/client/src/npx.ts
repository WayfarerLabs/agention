// The command the command line client's package installs.
export const cliCommand = "agention-cli";

// npxCommand is the shell command that runs a release of the command line
// client with npx, without a prompt to install it. In a project that has that
// version installed, npx runs that copy, which is how one not yet published is
// tried.
export function npxCommand(version: string): string {
  return `npx -y @wayfarerlabs/${cliCommand}@${version}`;
}

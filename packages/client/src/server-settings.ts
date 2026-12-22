import { canonicalOrigin } from "@wayfarerlabs/agention-api";
import { type ConnectAddress, parseConnectAddress } from "./connect-address.ts";
import { ClientError } from "./errors.ts";

// The variables that say how a program reaches the server: its origin, where
// to open connections to it, and Node's switch for skipping certificate
// checks, which is refused.
export interface ServerEnvironment {
  AGENTION_URL?: string | undefined;
  AGENTION_CONNECT?: string | undefined;
  NODE_TLS_REJECT_UNAUTHORIZED?: string | undefined;
}

// Where the server is: its canonical origin, and where connections open when
// that is not the origin's own host and port, such as a tunnel's port.
export interface ServerSettings {
  origin: string;
  connectAddress?: ConnectAddress | undefined;
}

// serverSettings reads where the server is, or throws a ClientError naming
// the setting to change. An empty variable counts as unset.
export function serverSettings(environment: ServerEnvironment): ServerSettings {
  // Credentials and message text never cross TLS that Node has not verified.
  if (environment.NODE_TLS_REJECT_UNAUTHORIZED === "0") {
    throw new ClientError(
      "setting",
      "NODE_TLS_REJECT_UNAUTHORIZED is 0, and credentials and message text go only over TLS " +
        "whose certificate Node has verified",
      "unset NODE_TLS_REJECT_UNAUTHORIZED",
    );
  }
  const url = environment.AGENTION_URL;
  if (url === undefined || url === "") {
    throw new ClientError(
      "setting",
      "AGENTION_URL is not set",
      "set AGENTION_URL to the Agention server's origin, such as https://agention.example.com",
    );
  }
  let origin: string;
  try {
    origin = canonicalOrigin(url);
  } catch (error) {
    throw new ClientError(
      "setting",
      `AGENTION_URL ${(error as Error).message}`,
      "set AGENTION_URL to the Agention server's origin",
    );
  }
  const connect = environment.AGENTION_CONNECT;
  if (connect === undefined || connect === "") {
    return { origin };
  }
  try {
    return { origin, connectAddress: parseConnectAddress(connect) };
  } catch (error) {
    throw new ClientError(
      "setting",
      `AGENTION_CONNECT ${(error as Error).message}`,
      "set AGENTION_CONNECT to the host and port to connect to in place of the origin's, such " +
        "as a tunnel's 127.0.0.1:8443, or unset it",
    );
  }
}

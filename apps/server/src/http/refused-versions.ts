import { generalApiVersion } from "@wayfarerlabs/agention-api";
import type { Context } from "hono";
import { approvedRetiredSigner, approvedSigner } from "../auth/agent-tokens.ts";
import { recordRefusedVersion, type Store } from "../store/index.ts";
import type { RateBudgets } from "./rates.ts";
import { failureLogger } from "./registration.ts";
import { bindingOf } from "./verifiers.ts";

// Recording the API version a session's bridge states on a call the server
// refuses for that version, so the sessions view can say the bridge is too
// old or too new. The refusal itself never changes: recording reads only the
// request's headers, before its body, answers nothing and writes only for a
// token an approved registration's key signed, never last seen, an audit
// event or a failure. A token naming a key no approved registration holds
// costs one indexed lookup, its signature never checked. A token naming an
// approved key spends a token of that key's budget for refused calls
// (trySpendForRefusedKey), and once that is spent its refused calls are
// neither verified nor recorded. No shared budget is spent, so bridges of an
// old release with keys the server does not know cannot lock out other
// agents, and nor is the key's own, so a forged token naming the key cannot
// keep its agent from working.

// The highest version recorded: a version stated above it is recorded as it,
// which is above every version a server serves all the same.
export const highestRecordedVersion = Number.MAX_SAFE_INTEGER;

// The agent API's versions, which the general API's continue: a call to the
// agent API records only a version that API had.
export const agentApiVersions = { first: 1, last: 9 } as const;

export interface RefusedVersions {
  // general records the general API version a request states, which the
  // server does not serve, for the approved registration whose key signed
  // the request's token: a registration's or a session's call, made alike
  // for the one request.
  general(c: Context, version: bigint): Promise<void>;
  // retired records the agent API version a request to the agent API's place
  // states, for the approved registration whose key signed its token as a
  // bridge released before the general API made one. Those bridges meant a
  // missing header as version 1.
  retired(c: Context, header: string | undefined): Promise<void>;
}

export function refusedVersions(options: {
  store: Store;
  origin: string;
  budgets: RateBudgets;
  log: (message: string) => void;
}): RefusedVersions {
  const { store, origin, budgets, log } = options;
  const admit = (key: string) => budgets.trySpendForRefusedKey(key);
  const failed = failureLogger(store, log, "record the API version a refused call stated");
  const record = async (find: () => Promise<number | undefined>, version: number) => {
    try {
      const registrationId = await find();
      if (registrationId !== undefined) {
        recordRefusedVersion(store, registrationId, version);
      }
    } catch (error) {
      failed(error);
    }
  };
  return {
    async general(c, version) {
      await record(
        () =>
          approvedSigner(
            store.db,
            c.req.header("authorization"),
            bindingOf(c, origin),
            store.clock(),
            admit,
          ),
        version > BigInt(highestRecordedVersion) ? highestRecordedVersion : Number(version),
      );
    },
    async retired(c, header) {
      const parsed = generalApiVersion.safeParse(header ?? "1");
      if (
        !parsed.success ||
        parsed.data < agentApiVersions.first ||
        parsed.data > agentApiVersions.last
      ) {
        return;
      }
      await record(
        () =>
          approvedRetiredSigner(
            store.db,
            c.req.header("authorization"),
            origin,
            store.clock(),
            admit,
          ),
        Number(parsed.data),
      );
    },
  };
}

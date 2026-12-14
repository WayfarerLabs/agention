import type { PasskeyList } from "@wayfarerlabs/agention-api";
import { type RefObject, useLayoutEffect, useState } from "react";
import { ApiFailure, request } from "../../api.ts";
import { Failure, focusLeftWith } from "../../components.tsx";
import { type Resource, useAction, useResource } from "../../data.ts";
import { passkeysSupported, signIn } from "../../passkeys.ts";
import { useSession } from "../../session.tsx";

// A change to a secret in Settings, such as adding a passkey or saving where
// voice sends recordings, needs a recent sign-in. While this browser's
// sign-in is not recent, each control such a change starts is held back,
// and right under it an offer to sign in again says what that unlocks and
// why, so the reason shows where the operator taps.

// The passkey list, which is where the API says whether the sign-in is
// recent.
export const loadPasskeys = () => request<PasskeyList>("GET", "/passkeys");

// useRecentSignIn loads whether this browser's sign-in is recent, for a
// section that does not show the passkey list itself.
export function useRecentSignIn(): Resource<boolean> {
  const passkeys = useResource(loadPasskeys);
  return { ...passkeys, data: passkeys.data?.recent };
}

// needingRecent runs a change that needs a recent sign-in. When the server
// finds the sign-in too old, though the page last saw it recent, the page
// reads it again, so it offers to sign in again.
export async function needingRecent<T>(change: Promise<T>, refresh: () => void): Promise<T> {
  try {
    return await change;
  } catch (failure) {
    if (failure instanceof ApiFailure && failure.code === "not_allowed") {
      refresh();
    }
    throw failure;
  }
}

export const unsupported =
  "This browser lacks the passkey support Agention needs, so it cannot do this.";

// RecentSignIn is the offer under a control held back for want of a recent
// sign-in, or under a group of them, shown while held: Sign in again to
// whatever unlocks says, as "turn on notifications", and the reason, whose id
// is reason, which each control it holds back names in its
// aria-describedby. Signing in again replaces this browser's session with a
// recent one, and refresh reads the sign-in again. If that read finds the
// control no longer held, focus goes to it, so the next tap does what the
// operator came to do, unless they have put focus somewhere since the press.
// Where it was then is kept, since some browsers, Safari among them, focus
// no button pressed. A read that settles with the control still held ends
// the wait, so a later unlock moves no focus. offer, when given, is the Sign
// in again button, for a section that puts focus on it.
export function RecentSignIn({
  held,
  unlocks,
  reason,
  refresh,
  control,
  offer,
}: {
  held: boolean;
  unlocks: string;
  reason: string;
  refresh: () => Promise<unknown>;
  control: RefObject<HTMLElement | null>;
  offer?: RefObject<HTMLButtonElement | null>;
}) {
  const session = useSession();
  const action = useAction();
  // Once signed in again: where focus was when Sign in again was pressed, and
  // whether the read of the sign-in that followed has settled.
  const [signedInAgain, setSignedInAgain] = useState<{ from: Element | null; read: boolean }>();
  useLayoutEffect(() => {
    if (signedInAgain === undefined) {
      return;
    }
    if (!held) {
      setSignedInAgain(undefined);
      if (focusLeftWith(signedInAgain.from)) {
        control.current?.focus();
      }
    } else if (signedInAgain.read) {
      setSignedInAgain(undefined);
    }
  }, [signedInAgain, held, control]);
  if (!held) {
    return null;
  }
  const again = async () => {
    const from = document.activeElement;
    const state = await action.run(signIn);
    if (state !== undefined) {
      session.update(state);
      setSignedInAgain({ from, read: false });
      await refresh().catch(() => undefined);
      setSignedInAgain((now) => (now === undefined ? now : { ...now, read: true }));
    }
  };
  return (
    <div className="recent-sign-in">
      {passkeysSupported() ? (
        <div className="actions">
          <button
            ref={offer}
            type="button"
            disabled={action.pending}
            aria-describedby={reason}
            onClick={() => void again()}
          >
            Sign in again to {unlocks}
          </button>
        </div>
      ) : (
        <p>{unsupported}</p>
      )}
      <p className="hint" id={reason}>
        Changes like this need a sign-in from the last 10 minutes.
      </p>
      <Failure failure={action.failure} />
    </div>
  );
}

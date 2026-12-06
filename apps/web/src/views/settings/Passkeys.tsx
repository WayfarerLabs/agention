import type {
  PasskeyList,
  PasskeyRemoved,
  PasskeySummary,
  SessionState,
} from "@wayfarerlabs/agention-api";
import { type FormEvent, type KeyboardEvent, useId, useRef, useState } from "react";
import { request } from "../../api.ts";
import {
  ConfirmButton,
  Failure,
  focusLeftWith,
  Loadable,
  Status,
  Tags,
} from "../../components.tsx";
import { useAction, useResource } from "../../data.ts";
import { cancelOnEscape, useFieldShortcuts } from "../../keyboard.tsx";
import { forgetDrafts } from "../../drafts/device.ts";
import { forgetNotificationsHere } from "../../push/subscription.ts";
import { Time } from "../../format.tsx";
import { addPasskey, passkeysSupported } from "../../passkeys.ts";
import { useSession } from "../../session.tsx";
import { loadPasskeys, needingRecent, RecentSignIn, unsupported } from "./RecentSignIn.tsx";
import type { SectionProps } from "./sections.ts";

// Settings' passkeys: the operator's passkeys, each named, with the one that
// signed this browser in marked. They add one on this device, rename any, and
// remove any but the last. Another device signs in with a passkey they hold
// and adds its own there. Adding and removing need a recent sign-in, which
// the section offers under each control it holds back; the list says whether
// the sign-in is recent.

// nameProblem says why a passkey name cannot be sent: a blank one.
export const nameProblem = (name: string) =>
  name.trim() === "" ? "Name the passkey first." : undefined;

// PasskeyNameField is the one field that names a passkey, with its form's
// keys, if any.
export function PasskeyNameField({
  label,
  value,
  onChange,
  problem,
  onKeyDown,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  problem: string | undefined;
  onKeyDown?: (event: KeyboardEvent) => void;
}) {
  const id = useId();
  return (
    <>
      <label htmlFor={id}>{label}</label>
      <p className="hint" id={`${id}-hint`}>
        Such as the device that holds it.
      </p>
      <input
        id={id}
        value={value}
        maxLength={50}
        aria-invalid={problem === undefined ? undefined : true}
        aria-describedby={`${id}-hint${problem === undefined ? "" : ` ${id}-error`}`}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={onKeyDown}
      />
      {problem !== undefined && (
        <p id={`${id}-error`} className="field-error">
          {problem}
        </p>
      )}
    </>
  );
}

// PasskeysSection is Settings' section of passkeys: the list, and adding one
// here.
export function PasskeysSection({ focusHeading }: SectionProps) {
  const passkeys = useResource(loadPasskeys);
  const fieldKeys = useFieldShortcuts("Settings", { leaveSettingsField: focusHeading });
  return (
    <Loadable data={passkeys.data} failure={passkeys.failure} retry={passkeys.refresh}>
      {(data) => <Passkeys data={data} refresh={passkeys.refresh} fieldKeys={fieldKeys} />}
    </Loadable>
  );
}

// Passkeys lists the operator's passkeys. The last one cannot be removed,
// recent sign-in or not, so it is never offered one.
function Passkeys({
  data,
  refresh,
  fieldKeys,
}: {
  data: PasskeyList;
  refresh: () => Promise<unknown>;
  // The section's key handler for its text fields, whose Escape leaves for
  // its heading (useFieldShortcuts).
  fieldKeys: (event: KeyboardEvent) => void;
}) {
  const onlyHint = useId();
  const only = data.passkeys.length === 1;
  return (
    <>
      <ul className="passkeys">
        {data.passkeys.map((passkey) => (
          <PasskeyItem
            key={passkey.id}
            passkey={passkey}
            held={!data.recent && !only}
            onlyHint={only ? onlyHint : undefined}
            refresh={refresh}
          />
        ))}
      </ul>
      {only && (
        <p id={onlyHint} className="hint">
          Your only passkey cannot be removed: add another first.
        </p>
      )}
      <AddHere recent={data.recent} refresh={refresh} fieldKeys={fieldKeys} />
    </>
  );
}

function PasskeyItem({
  passkey,
  held,
  onlyHint,
  refresh,
}: {
  passkey: PasskeySummary;
  // Whether Remove is held back for want of a recent sign-in.
  held: boolean;
  // What says why the only passkey cannot be removed, when it is the only one.
  onlyHint: string | undefined;
  refresh: () => Promise<unknown>;
}) {
  const id = useId();
  const session = useSession();
  const action = useAction();
  const [renaming, setRenaming] = useState(false);
  const renameButton = useRef<HTMLButtonElement>(null);
  const removeButton = useRef<HTMLButtonElement>(null);
  const [status, setStatus] = useState("");

  const remove = async () => {
    setStatus("");
    // Removing the passkey that signed this browser in signs it out, so from
    // here, as from Sign out, the page asks nothing more that needs the
    // session.
    const leaving = passkey.current;
    const release = leaving ? session.signingOut() : undefined;
    const removed = await action.run((csrf) =>
      needingRecent(
        request<PasskeyRemoved>("POST", `/passkeys/${passkey.id}/remove`, { csrf }),
        refresh,
      ),
    );
    if (removed?.signed_out === true) {
      // Signed out, the browser forgets its drafts as Sign out does, and its
      // notifications, which the server ended with the passkey.
      forgetDrafts();
      forgetNotificationsHere();
      const signedOut: SessionState = { signed_in: false, operator_exists: true };
      session.update(signedOut);
      return;
    }
    release?.();
    // A removal of this browser's passkey that failed reads the list again
    // here, since it could not while the browser was signing out: a sign-in
    // found too old is then offered again.
    if (leaving || removed !== undefined) {
      refresh();
    }
  };

  return (
    <li>
      <article className="passkey" aria-label={`Passkey ${passkey.name}`}>
        <h3>{passkey.name}</h3>
        <p className="where">
          Added <Time value={passkey.created_at} />
          {" · "}
          {passkey.last_used_at === undefined ? (
            "never used to sign in"
          ) : (
            <>
              last signed in <Time value={passkey.last_used_at} />
            </>
          )}
        </p>
        {passkey.current && <Tags tags={[{ label: "Signed in this browser", tone: "accent" }]} />}
        {renaming ? (
          <RenameForm
            passkey={passkey}
            onDone={(renamed) => {
              setRenaming(false);
              // Rename takes the form's place, and focus with it, unless the
              // operator moved focus elsewhere while a save was on its way.
              requestAnimationFrame(() => {
                if (focusLeftWith()) {
                  renameButton.current?.focus();
                }
              });
              if (renamed) {
                setStatus("Renamed.");
                refresh();
              }
            }}
          />
        ) : (
          <>
            <div className="actions">
              <button
                ref={renameButton}
                type="button"
                className="secondary"
                onClick={() => setRenaming(true)}
              >
                Rename
              </button>
              <ConfirmButton
                label="Remove"
                confirmLabel="Remove this passkey"
                question={
                  passkey.current
                    ? `Remove ${passkey.name}? It signed this browser in, so this browser signs out too.`
                    : `Remove ${passkey.name}? Every browser it signed in signs out.`
                }
                disabled={held || onlyHint !== undefined || action.pending}
                describedBy={held ? `${id}-recent` : onlyHint}
                onConfirm={() => void remove()}
                ref={removeButton}
              />
            </div>
            <RecentSignIn
              held={held}
              unlocks={`remove ${passkey.name}`}
              reason={`${id}-recent`}
              refresh={refresh}
              control={removeButton}
            />
          </>
        )}
        <Failure failure={action.failure} />
        {status !== "" && <Status>{status}</Status>}
      </article>
    </li>
  );
}

// RenameForm renames a passkey, ending by onDone, which says whether it did:
// on Save once the rename is done, or on Cancel or Escape in the form
// (cancelOnEscape).
function RenameForm({
  passkey,
  onDone,
}: {
  passkey: PasskeySummary;
  onDone: (renamed: boolean) => void;
}) {
  const action = useAction();
  const [name, setName] = useState(passkey.name);
  const [problem, setProblem] = useState<string>();
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const blank = nameProblem(name);
    setProblem(blank);
    if (blank !== undefined) {
      return;
    }
    const done = await action.run((csrf) =>
      request("POST", `/passkeys/${passkey.id}/name`, { csrf, body: { name } }),
    );
    if (done !== undefined) {
      onDone(true);
    }
  };
  return (
    <form
      noValidate
      onSubmit={(event) => void submit(event)}
      onKeyDown={cancelOnEscape(() => onDone(false))}
    >
      <PasskeyNameField label="New name" value={name} onChange={setName} problem={problem} />
      <Failure failure={action.failure} />
      <div className="actions">
        <button type="submit" disabled={action.pending}>
          Save
        </button>
        <button type="button" className="secondary" onClick={() => onDone(false)}>
          Cancel
        </button>
      </div>
    </form>
  );
}

// AddHere adds a passkey on this device, under the name given, offering to
// sign in again under Add while it is held back.
function AddHere({
  recent,
  refresh,
  fieldKeys,
}: {
  recent: boolean;
  refresh: () => Promise<unknown>;
  // The section's key handler for its text fields, whose Escape leaves for
  // its heading (useFieldShortcuts).
  fieldKeys: (event: KeyboardEvent) => void;
}) {
  const action = useAction();
  const [name, setName] = useState("");
  const [problem, setProblem] = useState<string>();
  const [status, setStatus] = useState("");
  const id = useId();
  const addButton = useRef<HTMLButtonElement>(null);
  const add = async (event: FormEvent) => {
    event.preventDefault();
    setStatus("");
    const blank = nameProblem(name);
    setProblem(blank);
    if (blank !== undefined) {
      return;
    }
    const added = await action.run(async (csrf) => {
      await needingRecent(addPasskey(name, csrf), refresh);
      return true;
    });
    if (added === true) {
      setName("");
      setStatus("Passkey added.");
      refresh();
    }
  };
  return (
    <section aria-labelledby={`${id}-heading`}>
      <h3 id={`${id}-heading`}>Add a passkey on this device</h3>
      <p className="hint">
        For another device, sign in there with a passkey you hold, such as your phone's, through
        that browser's cross-device sign-in, then add the device's own passkey there.
      </p>
      {passkeysSupported() ? (
        <form noValidate onSubmit={(event) => void add(event)}>
          <PasskeyNameField
            label="Passkey name"
            value={name}
            onChange={setName}
            problem={problem}
            onKeyDown={fieldKeys}
          />
          <Failure failure={action.failure} />
          <div className="actions">
            <button
              ref={addButton}
              type="submit"
              disabled={!recent || action.pending}
              aria-describedby={recent ? undefined : `${id}-recent`}
            >
              Add a passkey
            </button>
          </div>
          <RecentSignIn
            held={!recent}
            unlocks="add a passkey"
            reason={`${id}-recent`}
            refresh={refresh}
            control={addButton}
          />
          {status !== "" && <Status>{status}</Status>}
        </form>
      ) : (
        <p>{unsupported}</p>
      )}
    </section>
  );
}

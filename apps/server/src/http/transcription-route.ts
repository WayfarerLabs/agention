import {
  minRecordingBytes,
  type RecordingType,
  recordingTypes,
  type TranscriptionResult,
} from "@wayfarerlabs/agention-api";
import { ApiError, invalidInput } from "../errors.ts";
import { transcriptionConfig } from "../store/index.ts";
import { ProviderFailure } from "../transcription/provider.ts";
import type { BytesBody, OperationInput } from "./operations.ts";

// The transcribe operation: one recording in, its text out. The body is the
// recording itself, within the API's body cap like every other, and the
// server passes it to the provider in effect and keeps none of it.

// The body transcribing declares: the recording's bytes.
export const recordingBytes: BytesBody = {
  bytes: "body",
  description:
    `The recording's bytes, at least ${minRecordingBytes} of them, with a Content-Type of ` +
    "one of the types listed; a codecs parameter may follow the type.",
  types: recordingTypes,
};

// recordingTypeOf reads the recording's declared type, whose essence must be
// one the API takes; a codecs parameter may follow.
function recordingTypeOf(header: string | undefined): RecordingType | undefined {
  const essence = /^([^;\s]+)\s*(?:;.*)?$/s.exec(header ?? "")?.[1]?.toLowerCase();
  return recordingTypes.find((type) => type === essence);
}

// transcribe answers the text of the recording a request carries, through the
// provider in effect.
export async function transcribe({
  store,
  services,
  identity,
  request,
  signal,
  log,
}: OperationInput<unknown, unknown, unknown>): Promise<TranscriptionResult> {
  const config = transcriptionConfig(store, identity, services.voiceEnvironment);
  if (config === undefined) {
    throw new ApiError("not_found", "voice is not set up");
  }
  const type = recordingTypeOf(request.headers.get("content-type") ?? undefined);
  if (type === undefined) {
    throw invalidInput(undefined, `send the recording as ${recordingTypes.join(", ")}`);
  }
  // A body that stops arriving is a browser that cancelled or lost its
  // connection: the transcription was cancelled, which is no server fault.
  let audio: Uint8Array<ArrayBuffer>;
  try {
    audio = new Uint8Array(await request.arrayBuffer());
  } catch {
    log("transcription failed: cancelled");
    throw invalidInput(undefined, "the recording did not arrive whole");
  }
  if (audio.byteLength < minRecordingBytes) {
    throw invalidInput(undefined, `the recording is under ${minRecordingBytes} bytes`);
  }
  let text: string;
  try {
    text = await services.transcription.transcribe(config, { audio, type }, signal);
  } catch (error) {
    if (error instanceof ProviderFailure) {
      // Only the kind and the status: never the request, the key or the audio.
      log(
        `transcription failed: ${error.kind}` +
          (error.status === undefined ? "" : ` (status ${error.status})`),
      );
      throw new ApiError("provider_failed", error.message);
    }
    throw error;
  }
  return { text };
}

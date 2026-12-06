// How long, in seconds, a push may wait on its push service for its device:
// the TTL every push the server sends carries, a notification or a close
// alike. No push reaches a device later than this after it was sent, so the
// service worker forgets a close it kept once this has passed.
//
// This module imports nothing, so it has its own entry point, which the web
// UI's service worker loads without the schemas and Zod.
export const pushLifetime = 86_400;

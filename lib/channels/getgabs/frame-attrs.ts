/**
 * Client-safe iframe attributes for the embedded WhatsApp setup UI. Split out
 * of ./config so a browser component can import it — config.ts is `server-only`
 * because it reads partner secrets from the environment.
 *
 * The permissions are the ones the provider's docs require: `clipboard-write`
 * for pasting in the template designer, camera/microphone for media and voice
 * notes in the embedded chat.
 */
export const GETGABS_FRAME_ALLOW = "clipboard-write; camera; microphone";

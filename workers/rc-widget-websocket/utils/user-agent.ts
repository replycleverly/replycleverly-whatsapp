import type { DeviceType } from '../lib/types/chat-room.types';

/**
 * User-Agent → the three columns conversation_metadata keeps alongside the raw
 * string (browser, os, device_type).
 *
 * Deliberately a small hand-rolled matcher rather than a UA-parsing library:
 * the worker runs on Workers, this is the only place that needs it, and the
 * inbox shows the result as a hint ("Mobile · iOS · Safari"), never as
 * something the product branches on. Anything it cannot place stays null, and
 * the raw user_agent column is always written so a wrong guess is recoverable.
 *
 * Order matters throughout — every Chromium browser also claims 'Chrome' and
 * 'Safari', and every browser on iPadOS 13+ can claim 'Macintosh'.
 */

/** Browser families, most specific first: the later ones are substrings of the earlier. */
const BROWSER_RULES: { name: string; test: RegExp }[] = [
	{ name: 'Edge', test: /\bEdg(?:e|A|iOS)?\// },
	{ name: 'Opera', test: /\bOPR\/|\bOpera\b/ },
	{ name: 'Samsung Internet', test: /\bSamsungBrowser\// },
	{ name: 'Firefox', test: /\bFirefox\/|\bFxiOS\// },
	// Chrome on iOS is CriOS; on every other platform it is Chrome/Chromium.
	{ name: 'Chrome', test: /\bCriOS\/|\bChrome\/|\bChromium\// },
	// Last: only a browser that claimed none of the above is really Safari.
	{ name: 'Safari', test: /\bSafari\// },
];

/** OS families. iOS is checked before macOS — see the iPadOS note below. */
const OS_RULES: { name: string; test: RegExp }[] = [
	{ name: 'iOS', test: /\biPhone\b|\biPad\b|\biPod\b/ },
	{ name: 'Android', test: /\bAndroid\b/ },
	{ name: 'Windows', test: /\bWindows\b/ },
	{ name: 'Chrome OS', test: /\bCrOS\b/ },
	{ name: 'macOS', test: /\bMac OS X\b|\bMacintosh\b/ },
	{ name: 'Linux', test: /\bLinux\b|\bX11\b/ },
];

function matchFirst(rules: { name: string; test: RegExp }[], ua: string): string | null {
	for (const rule of rules) {
		if (rule.test.test(ua)) return rule.name;
	}
	return null;
}

/**
 * desktop / mobile / tablet, matching the conversation_metadata CHECK.
 *
 * The Android rule is the load-bearing one: Android phones carry 'Mobile' in
 * the token and Android tablets do not, so 'Android' WITHOUT 'Mobile' is a
 * tablet. Everything unrecognised stays 'unknown' rather than defaulting to
 * desktop, so the inbox never shows a device we did not actually identify.
 */
function detectDeviceType(ua: string): DeviceType {
	if (/\biPad\b/.test(ua)) return 'tablet';
	if (/\biPhone\b|\biPod\b/.test(ua)) return 'mobile';
	if (/\bAndroid\b/.test(ua)) return /\bMobile\b/.test(ua) ? 'mobile' : 'tablet';
	if (/\bTablet\b|\bPlayBook\b|\bKindle\b|\bSilk\b/.test(ua)) return 'tablet';
	if (/\bMobi\b|\bMobile\b|\bIEMobile\b|\bWindows Phone\b/.test(ua)) return 'mobile';
	if (/\bWindows\b|\bMacintosh\b|\bMac OS X\b|\bCrOS\b|\bX11\b|\bLinux\b/.test(ua)) return 'desktop';
	return 'unknown';
}

export type ParsedUserAgent = {
	browser: string | null;
	os: string | null;
	deviceType: DeviceType;
};

/** Parse a User-Agent header. An absent or blank header parses to all-unknown. */
export function parseUserAgent(userAgent: string | null | undefined): ParsedUserAgent {
	const ua = (userAgent ?? '').trim();
	if (!ua) return { browser: null, os: null, deviceType: 'unknown' };

	const os = matchFirst(OS_RULES, ua);
	return {
		browser: matchFirst(BROWSER_RULES, ua),
		// iPadOS 13+ ships a desktop-Safari UA string that says 'Macintosh' with
		// no iPad token; the touch-capable Macintosh gives it away. Without this
		// every modern iPad reads as a macOS desktop.
		os: os === 'macOS' && /\bMobile\/\w+/.test(ua) ? 'iOS' : os,
		deviceType: /\bMacintosh\b/.test(ua) && /\bMobile\/\w+/.test(ua) ? 'tablet' : detectDeviceType(ua),
	};
}

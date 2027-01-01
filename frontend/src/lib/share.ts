// Sharing the app (#95): the link, its QR code, the native share sheet and the clipboard.
// The QR is computed here, in the browser; nothing is sent to an external service.
import qrcode from "qrcode-generator";

export const APP_NAME = "invoice-agent";

/** Light modules around the code: the QR standard asks for 4, or scanners may miss it. */
export const QUIET_ZONE = 4;

/** The page origin and nothing else: a path or query could carry a case id or a token. */
export function shareUrl(location: Pick<Location, "origin"> = window.location): string {
  return location.origin;
}

export interface QrShape {
  /** Modules per side, quiet zone excluded. */
  modules: number;
  /** SVG path of the dark modules, one unit per module, from (0, 0). */
  path: string;
}

/** Error correction M: the usual level for a code shown on a screen. */
export function qrShape(text: string): QrShape {
  const qr = qrcode(0, "M");
  qr.addData(text);
  qr.make();
  const modules = qr.getModuleCount();
  let path = "";
  for (let row = 0; row < modules; row++) {
    for (let col = 0; col < modules; col++) {
      if (!qr.isDark(row, col)) continue;
      const start = col;
      while (col + 1 < modules && qr.isDark(row, col + 1)) col++;
      const width = col - start + 1;
      path += `M${start} ${row}h${width}v1h-${width}z`;
    }
  }
  return { modules, path };
}

type ShareNavigator = Partial<Pick<Navigator, "share" | "canShare">>;
type ClipboardNavigator = { clipboard?: Pick<Clipboard, "writeText"> };

function shareData(url: string): ShareData {
  return { title: APP_NAME, url };
}

/** Whether this browser has a native share sheet that takes the link. */
export function canShare(url: string, nav: ShareNavigator = navigator): boolean {
  if (typeof nav.share !== "function") return false;
  return typeof nav.canShare !== "function" || nav.canShare(shareData(url));
}

/** Closing the sheet without choosing an app is "cancelled", not a failure. */
export async function openShareSheet(
  url: string,
  nav: ShareNavigator = navigator,
): Promise<"shared" | "cancelled" | "failed"> {
  if (typeof nav.share !== "function") return "failed";
  try {
    await nav.share(shareData(url));
    return "shared";
  } catch (error) {
    return (error as { name?: unknown } | null)?.name === "AbortError" ? "cancelled" : "failed";
  }
}

/** False when the clipboard is missing (plain http, old browsers) or refused. */
export async function copyLink(url: string, nav: ClipboardNavigator = navigator): Promise<boolean> {
  if (!nav.clipboard) return false;
  try {
    await nav.clipboard.writeText(url);
    return true;
  } catch {
    return false;
  }
}

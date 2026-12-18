import { spawn } from "node:child_process";

function openerFor(url: string) {
  switch (process.platform) {
    case "win32":
      return {
        command: "rundll32",
        args: ["url.dll,FileProtocolHandler", url],
      };
    case "darwin":
      return { command: "open", args: [url] };
    default:
      return { command: "xdg-open", args: [url] };
  }
}

/** Opens `url` in the default browser without tying the browser's lifetime to this process. */
export function openBrowser(url: string): void {
  const { command, args } = openerFor(url);
  const child = spawn(command, args, {
    detached: true,
    stdio: "ignore",
    windowsHide: true,
  });
  child.once("error", (error) => {
    process.stderr.write(
      `sidecanvas: could not open a browser (${error.message}). Open ${url} yourself.\n`,
    );
  });
  child.unref();
}

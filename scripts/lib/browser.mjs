/** Where a Chromium may be: the one named in `ANYDAG_CHROMIUM`, Playwright's own, or a managed image's. */
const candidates = () =>
  [process.env.ANYDAG_CHROMIUM, undefined, "/opt/pw-browsers/chromium"].filter((c, i, a) => a.indexOf(c) === i);

/**
 * What `start` makes of the first Chromium that starts. When none does, the error says what each one
 * answered: the last candidate is a path most machines do not have, and its "does not exist" alone
 * hid why Playwright's own had failed (#1267).
 * @template T
 * @param {(executablePath: string | undefined) => Promise<T>} start
 * @returns {Promise<T>}
 */
export async function firstToLaunch(start) {
  const failures = [];
  for (const executablePath of candidates()) {
    try {
      return await start(executablePath);
    } catch (e) {
      failures.push(`${executablePath ?? "Playwright's own Chromium"}: ${e?.message ?? e}`);
    }
  }
  throw new Error(`no Chromium would start\n\n${failures.join("\n\n")}`);
}

/** A Chromium, launched. */
export const launch = (chromium) => firstToLaunch((executablePath) => chromium.launch(executablePath ? { executablePath } : {}));

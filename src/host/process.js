/** Local process helpers: detect and launch the EasyConnect client safely. */
import { spawn } from 'node:child_process';

/**
 * Whether an EasyConnect client process is already running.
 * Purely advisory: any failure (sandbox, missing tasklist) reads as false
 * and the caller simply spawns, which the client itself de-duplicates.
 */
export function clientRunning() {
  return new Promise((resolve) => {
    let done = false;
    const finish = (value) => {
      if (done) return;
      done = true;
      resolve(value);
    };
    try {
      const child = spawn('tasklist', ['/FI', 'IMAGENAME eq EasyConnect.exe', '/NH'], {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'ignore'],
        timeout: 5000,
      });
      let out = '';
      if (child.stdout !== null) child.stdout.on('data', (chunk) => { out += String(chunk); });
      child.on('error', () => finish(false));
      child.on('close', () => finish(out.includes('EasyConnect.exe')));
    } catch (error) {
      finish(false);
    }
  });
}

/**
 * Launch one detached EasyConnect process and wait for Node's spawn/error event.
 *
 * spawn() reports ENOENT / EACCES / bad PE asynchronously through the child's
 * 'error' event. Attaching a permanent error listener both keeps that event
 * from terminating the Host and lets callers report a real failure instead of
 * optimistically returning "started" before the process exists.
 * @param exe - absolute executable path (from config or the documented default)
 * @returns {Promise<{ok:true} | {ok:false,error:string}>}
 */
export function startEasyConnect(exe) {
  return new Promise((resolve) => {
    let child;
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };
    if (typeof exe !== 'string' || exe === '') {
      finish({ ok: false, error: 'spawn-failed: empty executable path' });
      return;
    }
    try {
      child = spawn(exe, [], { detached: true, stdio: 'ignore' });
    } catch (error) {
      finish({ ok: false, error: 'spawn-failed: ' + (error instanceof Error ? error.message : String(error)) });
      return;
    }
    child.on('error', (error) => {
      finish({ ok: false, error: 'spawn-failed: ' + (error instanceof Error ? error.message : String(error)) });
    });
    child.once('spawn', () => {
      try { child.unref(); } catch (error) { /* advisory */ }
      finish({ ok: true });
    });
  });
}

// Dev: runs the app and starts it again whenever it exits to pick up a change in src/
// (main.js watches src/ when KAGE_WATCH is set and exits with RESTART_CODE). Any other exit,
// e.g. Quit from the tray, ends this script too.
const { spawn } = require('child_process');
const path = require('path');
const electron = require('electron');

const RESTART_CODE = 75;
const env = { ...process.env, KAGE_WATCH: '1' };
delete env.ELECTRON_RUN_AS_NODE;

const run = () => {
  const child = spawn(electron, ['.'], { cwd: path.join(__dirname, '..'), env, stdio: 'inherit', windowsHide: false });
  child.on('exit', (code) => {
    if (code === RESTART_CODE) {
      console.log('[dev-watch] restarting');
      run();
    } else {
      process.exit(code ?? 0);
    }
  });
};

run();

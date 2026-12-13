# SharkBoard

A pen-first desktop whiteboard for sketching ideas, handwriting equations, and sharing a canvas in a meeting. New boards open on blank, continuously scrolling paper. The bar above the canvas changes the paper and canvas mode, and the right toolbar holds the drawing tools and brush sizes.

## Launch

From source with Node 22.12 or newer:

```sh
npm ci
npm start
```

On x86-64 Linux, build the standalone archive and Ubuntu package with `npm run package:linux`. The files land in `release/` and include Electron.

- **Portable** — extract `sharkboard-0.1.1-linux-x64.tar.gz` and run `./sharkboard` inside the extracted folder. Keep the folder where you want it, then run `./install-user.sh` from that folder to add a launcher and file association for your account.
- **Ubuntu** — run `sudo apt install ./release/sharkboard_0.1.1_amd64.deb`. Open SharkBoard from your applications menu or double-click a `.sharkboard` file.

## Set up a Wacom Intuos

Set the Intuos ExpressKeys to send these four keystrokes in your Wacom driver or desktop tablet settings.

| ExpressKey | Keystroke | Default SharkBoard action |
| --- | --- | --- |
| 1 | Ctrl+Alt+1 | Undo |
| 2 | Ctrl+Alt+2 | Redo |
| 3 | Ctrl+Alt+3 | Decrease active tool size |
| 4 | Ctrl+Alt+4 | Increase active tool size |

In SharkBoard's **Settings**, click a tablet shortcut to record the key combination your ExpressKey sends. Set the actions in the adjacent menus. The stylus button mapped to right-click holds the canvas to pan. The middle-click button acts as a primary click. A pen reporting a rear eraser can hold the eraser tool. Set these events independently in **Stylus buttons**.

Pressure-sensitive ink starts enabled. Smoothing starts at Off and can be increased under **Settings**. Physical button, pressure, and hover behavior depend on the Intuos model and driver. The automated suite uses simulated pen input.

On Linux, SharkBoard follows Electron's display backend selection. When comparing stylus or screen-sharing behavior between backends, pass `--ozone-platform=x11` or `--ozone-platform=wayland` to the portable or installed launcher.

## Work with boards

**File** holds New, Open, Open Recent, Save, Save As, and Export PDF. Save `.sharkboard` to keep the artwork editable. PDF export preserves vector strokes and the selected paper. Continuous boards export across US Letter pages when needed.

Scroll to pan, hold Space and drag to grab, and hold Ctrl or Command while scrolling to zoom. Use `[` and `]` to resize the active pen or eraser. Use **Focus mode** to hide the controls while sharing. The canvas shows a hover ring at the pen or mouse position, sized to the eraser when erasing, and the pen pointer stays visible over the controls.

## Verify

```sh
npm test
npm run check
npm run test:e2e
npm run package:linux
```

On Linux, run the Electron end-to-end tests from a graphical session or with `xvfb-run -a npm run test:e2e`. Packaging on Linux uses `tar` and `dpkg-deb`.

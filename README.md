# SharkBoard

A pen-first desktop whiteboard for sketching ideas, handwriting equations, and sharing a canvas in a meeting. Blank, continuously scrolling paper fills the window below the compact command bar. A slim tool rail sits along the right edge.

## Launch

From source with Node 22.12 or newer:

```sh
npm ci
npm start
```

On x86-64 Linux, build the standalone archive and Ubuntu package with `npm run package:linux`. The files land in `release/` and include Electron.

- **Portable** — extract `sharkboard-0.3.1-linux-x64.tar.gz` and run `./sharkboard` inside the extracted folder. Keep the folder where you want it, then run `./install-user.sh` from that folder to add a launcher and file association for your account.
- **Ubuntu** — run `sudo apt install ./release/sharkboard_0.3.1_amd64.deb`. Open SharkBoard from your applications menu or double-click a `.sharkboard` file.

## Set up a Wacom Intuos

Set the Intuos ExpressKeys to send these four keystrokes in your Wacom driver or desktop tablet settings.

| ExpressKey | Keystroke | Default SharkBoard action |
| --- | --- | --- |
| 1 | Ctrl+Alt+1 | Undo |
| 2 | Ctrl+Alt+2 | Redo |
| 3 | Ctrl+Alt+3 | Decrease active tool size |
| 4 | Ctrl+Alt+4 | Increase active tool size |

Open **Settings** from **Tools** to record each ExpressKey shortcut and choose its action. By default, the primary pen button (middle click) uses **Constrain shape** and the secondary button (right click) uses **Hold to grab**. Either button can be assigned **Primary click** to operate menus, buttons, and pickers. Configure the rear eraser separately if your pen has one.

Pressure-sensitive ink starts enabled. Smoothing starts at Off and can be increased under **Settings**. Physical button, pressure, and hover behavior depend on the Intuos model and driver. The automated suite uses simulated pen input.

Hold the primary button or Shift while drawing a selected line or arrow to snap it in 45° steps. Hold it while drawing a selected rectangle or ellipse to draw a square or circle.

On Linux, SharkBoard follows Electron's display backend selection. When comparing stylus or screen-sharing behavior between backends, pass `--ozone-platform=x11` or `--ozone-platform=wayland` to the portable or installed launcher.

## Work with boards

Use **Save** or **Export PDF** in the toolbar. The **File** menu also holds New, Open, Open Recent, and Save As. A `.sharkboard` file keeps the artwork editable. PDF export preserves vector strokes and paper, and uses multiple US Letter pages for continuous boards when needed.

**Edit** offers **Copy canvas view** to copy the current canvas view as an image. Both **Clear ink** in **Edit** and the floating **Clear** button ask before clearing the board. **Undo** restores the cleared ink in one step. Use **View** to change the paper and canvas mode, **Tools** to choose a drawing tool, and **Help** for keyboard shortcuts.

Quick swatches offer graphite, red, green, blue, and yellow. Open the ink palette for FrogSketch's 62 Professional shades or enter a custom color with hex or RGB.

Scroll to pan, hold Space and drag to grab, and hold Ctrl or Command while scrolling to zoom. Pen and shape widths run from 1 to 10 px and start at 2 px. Eraser size runs from 4 to 120 px and starts at 40 px. Use `[` and `]` to resize the active pen or eraser. Use **Focus mode** to hide the controls and fill the window with the canvas while sharing.

The pen cursor is a small dot. **Delete stroke** uses a small X. The hand cursor closes while grabbing, and the eraser ring shows the active eraser size. The pen cursor also stays visible over controls.

SharkBoard renders ink at up to 2× resolution on standard displays, uses native resolution on HiDPI displays, and caches completed strokes for dense boards.

**Eraser** (`E`) removes ink under the brush. **Delete stroke** (`D`) removes entire marks touched by the brush. Undo restores either kind of erasure. Saved boards and PDFs preserve erased gaps. Open boards with partial erasures in SharkBoard 0.3.0 or later.

## Verify

```sh
npm test
npm run check
npm run test:e2e
npm run package:linux
```

On Linux, run the Electron end-to-end tests from a graphical session or with `xvfb-run -a npm run test:e2e`. Packaging on Linux uses `tar` and `dpkg-deb`.

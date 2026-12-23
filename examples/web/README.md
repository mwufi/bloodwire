# Attractor lab

Blood integrates 16,384 particle paths. Three.js draws each path as seven connected line segments and a bright point at its head. The renderer and Blood read the same 1.5 MiB buffer.

From the repository root, run `npm ci` and `npm run dev` with Blood 0.0.19, Clang and `wasm-ld` on your path. Open the local URL Vite prints. To generate the single-file demo, run `npm run build:demo` and open `dist/Bloodwire.html`.

- Drag the canvas to orbit and scroll to zoom. On touch screens, drag and pinch.
- Use **1**, **2** or **3** to switch systems, **Space** to pause, **R** to reset and **I** to show the inspector.
- Edit `28.0` in the Lorenz equation in [flow/lib.blood](flow/lib.blood) to `30.0`. Vite recompiles the package. After a compatible build, the trails continue from their current positions.
- The frame counter measures calls at the JS/Wasm boundary. A GPU upload still happens when positions change. The initial seed and a hot reload are separate from normal simulation steps.

The fixed step clock can run several updates per frame. Pausing freezes the simulation while leaving the orbit controls active. The initial state respects reduced-motion preferences.

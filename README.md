# Word Hunt

A 4 × 4 grid word game built with plain HTML, CSS, JavaScript, and a zero-dependency Node.js server for **Solo** play and **Compete with Friends** timed rooms.

## Project Structure

- `index.html` — Page layout, Solo / With Friends mode switcher, room lobby & leaderboard, timer/score displays, 4 × 4 grid, word entry form, and results panel.
- `style.css` — Responsive light/dark themes, room lobby/standings UI, grid states, and game layout for desktop and mobile.
- `solver.js` — Word list loader, trie builder, depth-first search (DFS) board solver, scoring rules, and difficulty-based board generator (shared by browser and server).
- `game.js` — Solo and multiplayer game state management, synchronized countdown timer, live standings, word validation feedback, results display, and grid path highlighting.
- `server.js` — Zero-dependency Node.js HTTP + Server-Sent Events (SSE) server that serves the app and coordinates multiplayer rooms, boards, timers, and scoring.
- `words.txt` — ENABLE word list (one word per line).

## How to Run

### Full App (Solo + Compete with Friends)

From inside the project folder, run:

```bash
node server.js
```

(Or pick a custom port with `PORT=8001 node server.js`.)

Then open [http://localhost:8000](http://localhost:8000) in your browser. To compete with friends:

1. Switch to **With Friends** mode, enter your display name, choose a difficulty and timer (`1 min`, `2 min`, `3 min`, or `5 min`), and click **Create Room**.
2. Share the 4-character room code or click **Copy Invite Link** (`?room=CODE`). Friends on the same machine (another tab) or same network (`http://<your-ip>:<port>/?room=CODE`) can join right into the lobby.
3. The host clicks **Start Round** — everyone gets a synchronized 3-2-1 countdown, the exact same 4 × 4 board, a synced clock, a live leaderboard, and full end-of-round standings & word comparison.

### Static Solo-Only Mode

If you only want Solo mode without Node.js, you can still serve the folder with any static HTTP server:

```bash
python3 -m http.server 8000
```

### Deploying to Vercel

This repository includes `vercel.json`, `package.json`, and a serverless multiplayer API in `api/index.js`:

1. Import the GitHub repository in Vercel and deploy with the default settings (no build command needed; root directory `.`).
2. For reliable multi-instance **Compete with Friends** rooms in production on Vercel, connect **Upstash Redis** (from Vercel Marketplace → Storage) so `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` (or `KV_REST_API_URL` and `KV_REST_API_TOKEN`) are set in your project environment variables. Without Redis, the API falls back to warm-instance memory.

Use the **Light** / **Dark** appearance controls in the header to switch themes. On first visit, Word Hunt follows your system appearance; a manual choice is saved in this browser.

## Rules & Scoring

- Words must be at least **3 letters** long.
- Letters must connect between **touching squares** (horizontally, vertically, or diagonally).
- A square **cannot be used more than once** in the same word.
- Each word counts only once per round.
- **Points by length**:
  - 3–4 letters: **1** point
  - 5 letters: **2** points
  - 6 letters: **3** points
  - 7 letters: **5** points
  - 8+ letters: **11** points

## How the Solver Works (`solver.js`)

1. **Trie Construction**: When the page loads, `loadWordList()` fetches `words.txt`, trims each line, converts it to lowercase, and stores words of length 3+ in both a `Set` (for instant dictionary checks) and a prefix tree (**trie**).
2. **Prefix Pruning with DFS**: `solveBoard()` starts a depth-first search from each of the 16 grid squares. At each step, it only visits touching neighbor squares that haven't been used in the current path (`visited[nextIndex] === false`) and whose letter exists as a child of the current trie node. If no dictionary word starts with the current prefix, that branch stops immediately.
3. **Unique Results & Paths**: Every valid word found is saved once in a `Map` (`word -> array of square indices`), so clicking any word on the end-of-round results screen highlights a valid path on the grid.

## How the Board Generator Works (`solver.js`)

1. **Weighted Random Letters**: `createRandomBoard()` fills 16 squares using English letter frequencies (so common letters like `E`, `T`, `A`, `O` appear far more often than `Q`, `X`, `Z`).
2. **Difficulty Thresholds**: `generateBoard(difficulty)` solves each candidate board and checks its total word count against the difficulty minimum:
   - **Easy**: at least **150** words
   - **Medium**: at least **100** words
   - **Hard**: at least **50** words
3. **500-Attempt Limit**: If a candidate meets the threshold, it is returned right away. If 500 attempts finish without reaching the minimum, the generator returns the highest-word-count board it found.
